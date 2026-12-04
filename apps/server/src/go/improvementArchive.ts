import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const fail=()=>Object.assign(Error('GO_IMPROVEMENT_EVIDENCE_INVALID'),{code:'GO_IMPROVEMENT_EVIDENCE_INVALID'});
const check=(v:unknown)=>{if(!v)throw fail();};
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const number=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)?v:null;
const dist=(d:any)=>Object.fromEntries(['planned','measured','missing','mean','median','zero','below10','from10ToBelow100','full100'].map(k=>[k,number(d[k])]));
/** Explicit whitelist: private tasks, actions, gold and model working notes never survive this projection. */
export function projectGoImprovements(scoring:any,studies:any,repair:any){
 const body={version:'go-improvement-progress-v1',scoreDiagnosticHash:scoring.reportHash,studyPackHash:studies.packHash,repairPackHash:repair.packHash,
  scoring:scoring.cohorts.map((c:any)=>({model:String(c.model),score:dist(c.score),pointOnlyDiagnostic:dist(c.pointOnlyDiagnostic),
   winrateBottleneck:number(c.winrateBottleneck),saturatedCandidateWinrate:number(c.saturatedCandidateWinrate),
   baselineTiers:{easy:number(c.baselineTiers.easy),medium:number(c.baselineTiers.medium),hard:number(c.baselineTiers.hard)}})),
  studies:{conditions:studies.tasks.length,ruleMothers:6,stateMothers:6,measured:0,status:'prepared-unmeasured',
   ruleConditions:12,stateConditions:24,attackConditions:12},
  repair:repair.models.map((m:any)=>({name:String(m.name),realErrors:m.events.filter((e:any)=>e.role==='error').length,
   correctControls:m.events.filter((e:any)=>e.role==='correct-control').length,conditions:m.events.reduce((s:number,e:any)=>s+e.conditions.length,0),
   measured:0,selfDetect:null,feedbackRepair:null,harmfulCorrection:null})),
  items:[{id:'scoring',title:'评分诊断',status:'completed',note:'旧评分回放一致，新增损失与分布诊断；旧主分保留。'},
   {id:'rules',title:'规则遵循',status:'prepared',note:'辅助／无辅助配对，格式、首答合法率、超级劫分开。'},
   {id:'repair',title:'自我纠错',status:'prepared',note:'真实错误与正确对照；普通重答、中性复查、字段反馈。'},
   {id:'memory',title:'状态记忆',status:'prepared',note:'同棋谱的0／8K／32K字符距离与快照对照。'},
   {id:'submission',title:'思考效率',status:'implemented',note:'新两阶段提交政策已实现；真实交付率尚未测量。'},
   {id:'matrix',title:'扩模型与分层',status:'pending',note:'新云端条件待授权；易中难独立准入，不预设模型排序。'},
   {id:'games',title:'完整对局与评级',status:'pending',note:'先新政策试测，再按对手分层扩换色pair。'},
   {id:'extensions',title:'持续学习与抗干扰',status:'pending',note:'已准备两族干扰探针；学习曲线与攻击族留出待测。'}],
  notes:['题包与工程就绪不等于专项实测完成。','每种专项6母场景属于试测，不代表充分统计精度。',
   '字符距离不等于token距离；不同供应商分词不同。','目损单项是评分敏感性诊断，不替换旧主分。'],
  newModelCalls:0,newEngineCalls:0,overallScore:null,formalRankingReady:false,goBenchComparable:false};
 return {...body,progressHash:hash(body)};
}
export class GoImprovementArchive{
 constructor(private root:string){}
 private async readRaw(relative:string){
  const file=path.resolve(this.root,relative),root=await fs.realpath(this.root),real=await fs.realpath(file),stat=await fs.lstat(file);
  check(!stat.isSymbolicLink()&&stat.isFile()&&stat.size<=256*1024*1024&&real.toLowerCase().startsWith(root.toLowerCase()+path.sep)&&
   path.relative(root,real).toLowerCase()===path.normalize(relative).toLowerCase());
  return fs.readFile(real);
 }
 private async read(relative:string){const raw=await this.readRaw(relative);return {raw,data:JSON.parse(raw.toString('utf8'))};}
 async snapshot(){try{
  const directory='work/go-improvement-v1/',s=(await this.read(directory+'scoring-diagnostic.json')).data,
   p=(await this.read(directory+'studies.private.json')).data,r=(await this.read(directory+'repair.private.json')).data;
  const {reportHash,...sb}=s,{packHash,...rb}=r;check(reportHash===hash(sb)&&packHash===hash(rb));
  const scoringModule=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-scoring-v1.mjs')).href),
   studyModule=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-studies-v1.mjs')).href),
   repairModule=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-repair-v1.mjs')).href);
  studyModule.verifyStudyPack(p);check(hash(r.policy)===hash(repairModule.REPAIR_POLICY));
  const ids=['tt-calibration-v2-native','tt-calibration-v4-cloud-recovered'];
  for(const [i,id] of ids.entries()){
   const relative=`work/go-phase8/formal-acceptance-v1/${id}/report.json`,source=await this.read(relative);
   check(s.sources[i].file===relative&&s.sources[i].rawSHA256===sha(source.raw));
   check(hash(scoringModule.diagnoseCohort(source.data,i?'DeepSeek Flash':'Swift 1.5'))===hash(s.cohorts[i]));
  }
  const reports=new Map<string,any>();
  for(const id of ['blind-v3-native','renewal-full-native','blind-v3-cloud']){
   const relative=`work/go-phase8/formal-acceptance-v1/${id}/report.json`,source=await this.read(relative),pin=r.sources.find((x:any)=>x.file===relative);
   const {reportHash,...body}=source.data;
   check(pin?.rawSHA256===sha(source.raw)&&pin.reportHash===reportHash&&hash(body)===reportHash);reports.set(reportHash,source.data);
  }
  const blindModule=await import(pathToFileURL(path.join(this.root,'scripts/go-acceptance-blind-pack-v3.mjs')).href),
   renewalModule=await import(pathToFileURL(path.join(this.root,'scripts/go-acceptance-renewal-full.mjs')).href);
  for(const m of r.models){const seen=new Set<string>();for(const e of m.events){
   const source=reports.get(e.sourceReportHash),index=source?.results.findIndex((x:any)=>x.id===e.sourceId),x=source?.results[index];
   check(x&&e.model.id===source.plan.model.id&&m.modelId===e.model.id&&!seen.has(e.motherId));seen.add(e.motherId);
   check(e.motherId===(x.parentGameId??x.motherId)&&e.actualOutputHash===hash(x.output)&&hash(e.output)===hash(x.output)&&hash(e.grade)===hash(x.grade));
   const task=e.kind==='blind'?source.corpus.tasks[index]:renewalModule.fullRenewalTasks(source.corpus)[index];
   check(hash(task)===hash(e.task)&&e.prompt===(e.kind==='blind'?task.prompt:renewalModule.fullRenewalPrompt(task))&&
    hash(e.conditions)===hash(repairModule.repairConditions(e)));
   const grade=e.kind==='blind'?blindModule.gradeBlindV3(task,e.output):renewalModule.fullRenewalGrade(task,e.output);
   check(hash(grade)===hash(e.grade)&&(e.role==='error'?repairModule.errorFields(grade).length>0:e.role==='correct-control'&&grade.score===100&&repairModule.errorFields(grade).length===0));
  }}
  const projected=projectGoImprovements(s,p,r);let batch:any=null,measurements:any=null,finalAnalysisHash:string|null=null;
  try{
   const directory='work/go-improvement-v1/cloud-batch-v1/',plan=(await this.read(directory+'plan.private.json')).data,
    progress=(await this.read(directory+'progress.json')).data,auth=(await this.read(directory+'authorization.json')).data,
    {planHash,...pb}=plan,{authorizationHash,...ab}=auth;
   check(planHash===hash(pb)&&plan.plannedConditions===105&&plan.maxRequests===210&&authorizationHash===hash(ab)&&
    auth.confirmedByUser&&auth.answer==='授权本轮250元硬上限'&&auth.planHash===planHash&&auth.capCNY===250);
   const cashModule=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-batch-v1.mjs')).href),
    raw=(await this.readRaw(directory+'cash.jsonl')).toString('utf8'),rows=raw.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)),
    cash=cashModule.replayImprovementCash(rows,planHash);
   batch={status:String(progress.status),planned:105,completed:number(progress.completed),requests:number(progress.requests),authorized:true,
    reservedRequests:cash.requests,cashExposureUpperCNY:cash.exposureUpperCNY,capCNY:250,actualInvoiceCNY:null,
    reasoningChars:number(progress.progress?.reasoningChars),answerChars:number(progress.progress?.answerChars),
    lastGeneratedAt:typeof progress.progress?.lastGeneratedAt==='string'?progress.progress.lastGeneratedAt:null,
    updatedAt:typeof progress.at==='string'?progress.at:null,source:'live-sidecar-and-replayed-cash-ledger; final-model-results-not-yet-audited'};
   try{
    const analysis=(await this.read(directory+'analysis.json')).data,finalize=(await this.read(directory+'finalize-progress.json')).data,
     receipt=(await this.read(directory+'final-analysis-v1.log.receipt.json')).data,log=await this.readRaw(directory+'final-analysis-v1.log'),
     report=(await this.read(directory+'report.private.json')).data,collection=(await this.read(directory+'collection.private.json')).data,
     {analysisHash,...body}=analysis,{reportHash,...reportBody}=report,{collectionHash,...collectionBody}=collection;
    check(analysisHash===hash(body)&&finalize.status==='completed'&&finalize.analysisHash===analysisHash&&
     receipt.exitCode===0&&receipt.sha256===sha(log)&&reportHash===hash(reportBody)&&collectionHash===hash(collectionBody)&&
     analysis.planHash===planHash&&analysis.reportHash===reportHash&&analysis.collectionHash===collectionHash&&
     report.planHash===planHash&&report.collectionHash===collectionHash&&collection.planHash===planHash&&
     report.results.length===105&&collection.results.length===105&&analysis.cash.ledgerTailHash===cash.previous&&
     analysis.modelRequests===cash.requests&&analysis.measurements.closed===105&&
     ['completeAuthorizedConditions','frozenSources','actualOwnErrorSources','durableAttempts','streamCaptureReplay','cashChain','exactGrades','globalTwoHorizonGrades'].every(k=>analysis.checks[k]===true));
    const analyzer=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-analysis-v1.mjs')).href),
     resource=await import(pathToFileURL(path.join(this.root,'scripts/go-strength-resource-probe.mjs')).href);
    check(finalize.analyzerSourceHash===hash((await this.readRaw('scripts/go-improvement-analysis-v1.mjs')).toString('utf8')));
    for(const pin of plan.sources)check(hash((await this.readRaw(pin.file)).toString('utf8'))===pin.hash);
    for(const [i,c] of plan.conditions.entries()){
     const x=collection.results[i],y=report.results[i];analyzer.verifySubmission(plan,c,x);check(y.id===c.id&&hash(y.output)===hash(x.output));
     const grade=c.kind==='study'?studyModule.gradeStudyAnswer(c.task,y.output):c.kind==='repair'?repairModule.gradeRepairAnswer(c.event,c.branch,y.output):
      resource.gradeResourceAnswer(c.task,plan.corpus.engineIdentity,y.output,y.search);
     check(hash(grade)===hash(y.grade));
    }
    const summary=analyzer.summarizeMeasurements(plan,report.results);check(hash(summary)===hash(analysis.measurements));
    // Whitelisted aggregate schema is reconstructed from validated results, never copied from private reports.
    measurements=summary;finalAnalysisHash=analysisHash;batch.status='audited';batch.source='final-offline-stream-audit-receipt-and-grade-replay';
   }catch{/* Final analysis is absent or unverified; live progress remains separate from measured scores. */}
  }catch{/* A partial live write is unknown progress, not proof of zero or a failed frozen diagnosis. */}
  let selectedDirectory='work/go-improvement-v1/cloud-batch-v1/';
  try{
   const active=(await this.read('work/go-improvement-v1/active-batch.json')).data;
   if((active.version===2&&active.directory==='work/go-improvement-v1/aliyun-batch-v2')||(active.version===3&&active.directory==='work/go-improvement-v1/aliyun-batch-v3')){
    const isRecovery=active.version===3,analyzerFile=isRecovery?'scripts/go-improvement-aliyun-analysis-v3.mjs':'scripts/go-improvement-aliyun-analysis-v2.mjs',auditLog=isRecovery?'final-analysis-v3.log':'final-analysis-v2.log';
    selectedDirectory=active.directory+'/';batch=null;measurements=null;finalAnalysisHash=null;
    const plan=(await this.read(selectedDirectory+'plan.private.json')).data,auth=(await this.read(selectedDirectory+'authorization.json')).data,
     progress=(await this.read(selectedDirectory+'progress.json')).data,switched=(await this.read('work/go-improvement-v1/aliyun-switch-v1/authorization.json')).data,
     {planHash,...pb}=plan,{authorizationHash,...ab}=auth,{authorizationHash:switchHash,...switchBody}=switched;
    check(planHash===hash(pb)&&active.planHash===planHash&&authorizationHash===hash(ab)&&switchHash===hash(switchBody)&&
     auth.answer===(isRecovery?'继续':'那就用阿里的节点，继续推进至完成')&&auth.confirmedByUser&&auth.planHash===planHash&&auth.capCNY===250&&auth.maxRequests===210&&
     plan.switchAuthorizationHash===switchHash&&plan.plannedConditions===105&&plan.cashPolicy.automaticPostpaidFallback===false&&
     plan.models.every((m:any)=>new URL(m.baseUrl).host==='token-plan.cn-beijing.maas.aliyuncs.com'));
    if(isRecovery){const user=(await this.read(selectedDirectory+'user-authorization.json')).data,{authorizationHash:userHash,...userBody}=user,
      previous=(await this.read('work/go-improvement-v1/aliyun-batch-v2/plan.private.json')).data,{planHash:previousHash,...previousBody}=previous;
     check(userHash===hash(userBody)&&previousHash===hash(previousBody)&&user.confirmedByUser&&user.answer==='继续'&&auth.explicitRecovery&&auth.maxNewRequests===38&&
      auth.sourceAuthorizationHash===userHash&&plan.recovery.authorizationHash===userHash&&user.sourcePlanHash===previousHash&&plan.recovery.planHash===previousHash&&
      hash(plan.conditions)===hash(previous.conditions)&&hash(plan.policy)===hash(previous.policy)&&hash(plan.models)===hash(previous.models)&&hash(plan.origin)===hash(previous.origin));}
    const cashModule=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-batch-v1.mjs')).href),
     cashRows=(await this.readRaw(plan.origin.directory+'/cash.jsonl')).toString('utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)),
     cash=cashModule.replayImprovementCash(cashRows,plan.origin.planHash);
    check(hash(cashRows)===plan.origin.cashLedgerHash&&hash(cash)===hash(plan.origin.cash));
    batch={status:String(progress.status),planned:105,completed:number(progress.completed),requests:number(progress.requests),authorized:true,
     reservedRequests:isRecovery?number(plan.recovery.existingActualRequests):cash.requests,cashExposureUpperCNY:cash.exposureUpperCNY,capCNY:250,actualInvoiceCNY:null,channel:'aliyun-token-plan',
     recovery:isRecovery,reused:number(isRecovery?plan.recovery.imports.length:plan.origin.imports.length),remaining:number(isRecovery?plan.recovery.remainingIds.length:plan.origin.remainingIds.length),
     interruptedPriorRequests:number(plan.origin.interruptedIds.length+(isRecovery?plan.recovery.interruptedAttempts.length:0)),
     models:plan.models.map((m:any)=>String(m.name)),reasoningChars:number(progress.progress?.reasoningChars),answerChars:number(progress.progress?.answerChars),
     lastGeneratedAt:typeof progress.progress?.lastGeneratedAt==='string'?progress.progress.lastGeneratedAt:null,updatedAt:typeof progress.at==='string'?progress.at:null,
     source:'authorized-provider-switch; original cash reserves retained; existing TokenPlan quota and invoice unknown'};
    try{
     const analysis=(await this.read(selectedDirectory+'analysis.json')).data,finalize=(await this.read(selectedDirectory+'finalize-progress.json')).data,
      receipt=(await this.read(selectedDirectory+auditLog+'.receipt.json')).data,log=await this.readRaw(selectedDirectory+auditLog),
      report=(await this.read(selectedDirectory+'report.private.json')).data,collected=(await this.read(selectedDirectory+'collection.private.json')).data,
      {analysisHash,...an}=analysis,{reportHash,...rr}=report,{collectionHash,...cc}=collected;
     check(analysisHash===hash(an)&&reportHash===hash(rr)&&collectionHash===hash(cc)&&finalize.status==='completed'&&finalize.analysisHash===analysisHash&&
      receipt.exitCode===0&&receipt.sha256===sha(log)&&analysis.planHash===planHash&&analysis.reportHash===reportHash&&analysis.collectionHash===collectionHash&&
      report.collectionHash===collectionHash&&report.planHash===planHash&&collected.planHash===planHash&&report.results.length===105&&collected.results.length===105&&
      analysis.cash.originalLedgerTailHash===cash.previous&&analysis.modelRequests===collected.requests&&analysis.modelRequests<=210&&
      ['completeAuthorizedConditions','frozenSources','actualOwnErrorSources','durableAttempts','streamCaptureReplay','cashChain','quotaChain','exactGrades','globalTwoHorizonGrades','providerStratified'].every(k=>analysis.checks[k]===true));
     if(isRecovery)check(['explicitRecoveryAuthorized','rawImportsPreserved','allInterruptedAttemptsIncluded'].every(k=>analysis.checks[k]===true)&&analysis.modelRequests<=126&&analysis.recoveryRequests<=38);
     const analyzer=await import(pathToFileURL(path.join(this.root,analyzerFile)).href),
      originalAnalyzer=await import(pathToFileURL(path.join(this.root,'scripts/go-improvement-analysis-v1.mjs')).href),
      resource=await import(pathToFileURL(path.join(this.root,'scripts/go-strength-resource-probe.mjs')).href);
     check(finalize.analyzerSourceHash===hash((await this.readRaw(analyzerFile)).toString('utf8')));
     for(const pin of plan.sources)check(hash((await this.readRaw(pin.file)).toString('utf8'))===pin.hash);
     for(const [i,c] of plan.conditions.entries()){
      const x=collected.results[i],y=report.results[i];originalAnalyzer.verifySubmission(plan,c,x);check(y.id===c.id&&hash(y.output)===hash(x.output));
      const pin=(isRecovery?plan.recovery.imports:plan.origin.imports).find((p:any)=>p.id===c.id);if(pin)check(hash((await this.read(pin.file)).data)===pin.resultHash&&hash(x)===pin.resultHash);
      const grade=c.kind==='study'?studyModule.gradeStudyAnswer(c.task,y.output):c.kind==='repair'?repairModule.gradeRepairAnswer(c.event,c.branch,y.output):resource.gradeResourceAnswer(c.task,plan.corpus.engineIdentity,y.output,y.search);
      check(hash(grade)===hash(y.grade));
     }
     const summary=analyzer.stratifiedSummary(plan,report);check(hash(summary)===hash(analysis.measurements));
     measurements=summary;finalAnalysisHash=analysisHash;batch.status='audited';batch.source='provider-stratified-offline-audit-and-grade-replay';
    }catch{/* Final scores remain unpublished until the real audit receipt and projections verify. */}
   }
  }catch{/* An invalid active continuation cannot fall back to the old, stopped batch. */}
  const {progressHash:old,...body}=projected;
  if(batch)body.items=body.items.map(item=>item.id==='matrix'?{...item,status:measurements?'measured':batch.status==='graded'?'collected':'running',
   note:batch.channel==='aliyun-token-plan'?(batch.recovery?'已授权恢复剩余19个条件，复用86个完整结果；中断请求保留，渠道分别报告，原210请求／250元上限不变。':'已按授权切换阿里节点，复用原结果并采集剩余条件；渠道分别报告，最多210请求、250元。'):'已授权Flash69专项及Pro36全局，最多210请求、250元；Qwen和完整对局另列。'}:item);
  if(measurements){
   body.newModelCalls=batch.requests;body.newEngineCalls=number((await this.read(selectedDirectory+'report.private.json')).data.engineCalls)??0;
   body.items=body.items.map(item=>['rules','repair','memory','submission'].includes(item.id)?{...item,status:'measured'}:item.id==='extensions'?{...item,status:'partly-measured',note:'两族抗干扰试测完成；持续学习与攻击族留出待测。'}:item);
  }
  const live={...body,batch,measurements,finalAnalysisHash};return {...live,progressHash:hash(live)};
 }catch{throw fail();}}
 async list(){return this.snapshot();}
}
