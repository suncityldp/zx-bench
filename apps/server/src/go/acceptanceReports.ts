import fs from 'node:fs/promises';import path from 'node:path';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const ids=['cohort-analysis','prospective-analysis','prospective-analysis-v2','prospective-analysis-v3','prospective-analysis-v4'] as const;
const fail=()=>Object.assign(Error('GO_ACCEPTANCE_REPORT_INVALID'),{code:'GO_ACCEPTANCE_REPORT_INVALID'});
const check=(v:unknown)=>{if(!v)throw fail();},isHash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const count=(v:unknown)=>{check(Number.isSafeInteger(v)&&Number(v)>=0);return Number(v);};
const value=(v:unknown,low=0,high=100)=>{check(v===null||typeof v==='number'&&Number.isFinite(v)&&v>=low&&v<=high);return v as number|null;};
function stats(s:any){const r={mothers:count(s.mothers),measuredMothers:count(s.measuredMothers),unmeasuredMothers:count(s.unmeasuredMothers),conditions:count(s.conditions),measuredConditions:count(s.measuredConditions),mean:value(s.meanOfCompleteMotherMeans),ceilingMothers:count(s.ceilingMothers),floorMothers:count(s.floorMothers)};check(r.measuredMothers+r.unmeasuredMothers===r.mothers&&r.measuredConditions<=r.conditions&&r.ceilingMothers+r.floorMothers<=r.measuredMothers&&(r.mean===null)===(r.measuredMothers===0));return r;}
function difference(s:any){return {mothers:count(s.mothers),measuredMothers:count(s.measuredMothers),conditions:count(s.conditions),measuredConditions:count(s.measuredConditions),meanDelta:value(s.meanOfCompleteMotherMeans,-100,100)};}
function contrast(s:any){return {measuredPairs:count(s.measuredPairs),excludedMothers:count(s.excludedMothers),meanDelta:value(s.meanDelta,-100,100)};}
const groupLabels:Record<string,string>={state:'状态与规则',state_rules:'状态与规则',local_target:'局部目标',tactical:'战术与反击',tactics_counterplay:'战术与反击',plan_repair:'预置计划调整',recovery:'劣势恢复',local_global:'局部与全局',adaptation:'计划调整'};
function resources(r:any){const rows:any[]=[];
 if(!r.resources)return rows;
 for(const [scope,label] of [['blind','新版留出'],['global','全局选点']])for(const mode of ['native','cloud']){
  const z=r.resources[scope]?.[mode];check(z?.reportHash===r[scope][mode].reportHash&&z.mode===mode&&z.actualChargeCNY===null);
  const p={scope:label,model:mode==='native'?'Swift':'DeepSeek',id:scope+'-'+mode,planned:count(z.plannedConditions),
   called:count(z.calledConditions),observed:count(z.observedConditions),uncalled:count(z.uncalledConditions),attempts:count(z.attempts),
   additionalAttempts:count(z.additionalAttempts),knownUsageAttempts:count(z.knownUsageAttempts),unknownUsageAttempts:count(z.unknownUsageAttempts),
   knownInputTokens:count(z.knownInputTokens),knownOutputTokens:count(z.knownOutputTokens),knownTotalTokens:count(z.knownTotalTokens),
   knownElapsedConditions:count(z.collectionElapsedMs.knownConditions),meanElapsedMs:value(z.collectionElapsedMs.mean,0,Number.MAX_SAFE_INTEGER),
   p50ElapsedMs:value(z.collectionElapsedMs.p50,0,Number.MAX_SAFE_INTEGER),p90ElapsedMs:value(z.collectionElapsedMs.p90,0,Number.MAX_SAFE_INTEGER),
   maxElapsedMs:value(z.collectionElapsedMs.max,0,Number.MAX_SAFE_INTEGER),observedRestarts:count(z.observedRestarts),
   observedCompactions:count(z.observedCompactions),unknownRecoveryAttempts:count(z.unknownRecoveryAttempts),
   knownUsageCostUpperCNY:value(z.knownUsageCostUpperCNY,0,Number.MAX_SAFE_INTEGER),ledgerExposureUpperCNY:value(z.ledgerExposureUpperCNY,0,Number.MAX_SAFE_INTEGER),
   unresolvedBillingAttempts:z.unresolvedBillingAttempts===null?null:count(z.unresolvedBillingAttempts),actualChargeCNY:null,
   ...(z.observedOutputCommits===undefined?{}:{observedOutputCommits:count(z.observedOutputCommits)})};
  check(p.planned===36&&p.called+p.uncalled===p.planned&&p.observed<=p.called&&p.attempts>=p.called&&p.additionalAttempts===p.attempts-p.called
   &&p.knownUsageAttempts+p.unknownUsageAttempts===p.attempts&&p.knownInputTokens+p.knownOutputTokens===p.knownTotalTokens
   &&p.knownElapsedConditions<=p.called&&(p.meanElapsedMs===null)===(p.knownElapsedConditions===0)
   &&[p.p50ElapsedMs,p.p90ElapsedMs,p.maxElapsedMs].every(x=>(x===null)===(p.knownElapsedConditions===0))
   &&p.observedRestarts+p.observedCompactions+p.unknownRecoveryAttempts<=p.additionalAttempts);
  if(mode==='native')check(p.knownUsageCostUpperCNY===null&&p.ledgerExposureUpperCNY===null&&p.unresolvedBillingAttempts===null);
  rows.push(p);
 }return rows;
}
/** Explicit projection also protects against newly added private fields in later reports. */
export function projectGoAcceptanceAnalysis(id:string,r:any){check((ids as readonly string[]).includes(id));const {analysisHash,...body}=r;
 check(isHash(analysisHash)&&hash(body)===analysisHash&&Array.isArray(r.sourceReportHashes)&&r.sourceReportHashes.length===4&&r.sourceReportHashes.every(isHash)&&new Set(r.sourceReportHashes).size===4);
 check(Array.isArray(r.completedFrozenVerifications)&&r.completedFrozenVerifications.length===4&&r.completedFrozenVerifications.every((v:any,i:number)=>v.verified===true&&v.reportHash===r.sourceReportHashes[i]));
 const ordered=id==='cohort-analysis'?[r.renewal?.native?.reportHash,r.renewal?.cloud?.reportHash,r.blind?.native?.reportHash,r.blind?.cloud?.reportHash]:[r.blind?.native?.reportHash,r.blind?.cloud?.reportHash,r.global?.native?.reportHash,r.global?.cloud?.reportHash];check(hash(ordered)===hash(r.sourceReportHashes));
 const rows:any[]=[],comparisons:any[]=[],coverage:any[]=[],confidence:any[]=[],modelDifferences:any[]=[];
 for(const mode of ['native','cloud']){const model=mode==='native'?'Swift':'DeepSeek',b=r.blind[mode];
  coverage.push({model,mothers:count(b.mothers),conditions:count(b.conditions),observed:count(b.observed),primaryMeasured:count(b.actionOrStateMeasured),structuralUnmeasured:count(b.structuralActionNonidentifiability.length),resourceOrProviderMissing:count(b.providerOrResourceMissing.length)});
  for(const [key,label] of [['fivePlyAction','五手动作'],['reportedBranchValues','报告分支值'],['state','历史状态']])rows.push({id:model+'-'+key,model,scope:label,...stats(b.byAxis[key])});
  for(const [key,label] of [['horizonAction','三／五手动作'],['horizonBranchValues','三／五手分支值'],['branchCountAction','3／5 分支动作'],['branchCountValues','3／5 分支值'],['observation','历史／棋盘状态']])comparisons.push({id:model+'-'+key,model,scope:label,...contrast(b.controls[key])});
  const mothers=new Map<string,number[]>();for(const x of b.confidence){check(typeof x.motherId==='string'&&/^[a-zA-Z0-9_-]+$/.test(x.motherId));const n=value(x.brier,0,1);check(n!==null);const a=mothers.get(x.motherId)??[];a.push(n as number);mothers.set(x.motherId,a);}
  const means=[...mothers.values()].map(a=>a.reduce((n,x)=>n+x,0)/a.length);confidence.push({model,measuredMothers:means.length,conditions:count(b.confidence.length),meanMotherBrier:means.length?means.reduce((n,x)=>n+x,0)/means.length:null});
  if(id==='cohort-analysis')for(const [group,s] of Object.entries(r.renewal[mode].groups)) {check(group in groupLabels);rows.push({id:model+'-development-'+group,model,scope:'开发：'+groupLabels[group],...stats(s)});}
  else for(const [split,label] of [['development','全局开发'],['blind','全局留出']])rows.push({id:model+'-'+split,model,scope:label,...stats(r.global[mode].bySplit[split])});
 }
 if(id==='cohort-analysis')for(const [group,s] of Object.entries(r.renewal.cloudMinusNativeByGroup)){check(group in groupLabels);modelDifferences.push({id:group,scope:'开发：'+groupLabels[group],...difference(s)});}
 else{for(const [split,label] of [['development','全局开发'],['blind','全局留出']])modelDifferences.push({id:split,scope:label,...difference(r.global.cloudMinusNativeBySplit[split])});for(const [key,label] of [['cloudMinusNativeAction','留出动作／状态'],['cloudMinusNativeBranch','留出分支值']])modelDifferences.push({id:key,scope:label,...difference(r.blind[key])});}
 const gates=id!=='cohort-analysis'?Object.fromEntries(['qualifiedBlindBothHorizons','fullBlindPrimaryScores','fullGlobalPrimaryScores','wholeBoardSourceQuota'].map(k=>{check(typeof r.gates[k]==='boolean');return [k,r.gates[k]];})):null;
 const recovery=id==='prospective-analysis-v4'?r.recoveryEvidence:null;
 if(recovery)check(isHash(recovery.scopeHash)&&isHash(recovery.recoveryReportHash)&&isHash(recovery.originalReportHash)
  &&recovery.conditions===36&&recovery.requests===37&&recovery.recoveryRequests===1&&recovery.originalMeasured===35
  &&recovery.recoveredMeasured===36&&recovery.postExposureDevelopmentRecovery===true&&recovery.originalPrimaryMissingRetained===true
  &&recovery.targetId==='acceptance-tt-selfplay-126102-selfplay-43'&&Object.values(r.gates).every(x=>x===true));
 if(recovery){const z=r.resources?.global?.cloud;check(z?.attempts===37&&z.additionalAttempts===1
  &&z.observedOutputCommits===1&&z.unknownRecoveryAttempts===0&&z.calledConditions===36&&z.observedConditions===36);}
 return {id,label:id==='cohort-analysis'?'完整开发校准与首次留出':id==='prospective-analysis-v4'?'本版全局校准含恢复：36条件／37请求':id==='prospective-analysis-v3'?'新版留出与云端补齐后的全局校准':'新版留出与全局选点校准',analysisHash,sourceReportHashes:r.sourceReportHashes,rows,comparisons,coverage,confidence,modelDifferences,gates,resourceRows:resources(r),
  ...(recovery?{recoveryIncluded:{conditions:36,requests:37,recoveryRequests:1,originalMeasured:35,recoveredMeasured:36,
   scopeHash:recovery.scopeHash,recoveryReportHash:recovery.recoveryReportHash,originalReportHash:recovery.originalReportHash,
   originalPrimaryMissingRetained:true,postExposureDevelopmentRecovery:true}}:{}),
  exportScope:'safe-analysis-projection-no-private-inputs-or-gold',formalAcceptancePassed:false,formalRankingReady:false,
  limits:[...(recovery?['本版计入一次已授权的开发题答案提交恢复：36条件／37请求；原协议35/36记录保留。','恢复发生于已暴露开发题，资源政策不完全一致，独立留出结果未改动。','恢复后的耗时累加原尝试及答案提交，排除人工批准与排队等待。']:[]),'按母场景汇总，变体不增加独立样本数。','三／五手改变目标窗口，3／5 分支改变报告负担，不能单独解释为内部搜索深度或宽度。','当前置信度只作小样本诊断，不发布不确定性能力排名。','分项不混为综合分，不进入官方 Elo。']};
}
export class GoAcceptanceReports{
 constructor(private root:string){}
 private async read(relative:string){const base=await fs.realpath(path.join(this.root,'work/go-phase8/formal-acceptance-v1')),file=path.resolve(base,relative),real=await fs.realpath(file),stat=await fs.lstat(file);
  if(path.relative(base,real).toLowerCase()!==path.normalize(relative).toLowerCase()||!real.toLowerCase().startsWith(base.toLowerCase()+path.sep)||stat.isSymbolicLink()||!stat.isFile()||stat.size>4*1024*1024)throw fail();return JSON.parse(await fs.readFile(real,'utf8'));}
 async report(id:string){check((ids as readonly string[]).includes(id));const r=await this.read(id+'/report.json');
  if(id==='cohort-analysis'){const v=await this.read(id+'.log.receipt.json');check(v.exitCode===0);}else{const v=await this.read(id+'/verification.json');check(v.verified===true&&v.analysisHash===r.analysisHash);}
  return projectGoAcceptanceAnalysis(id,r);}
 async recovery(){const r=await this.read('cloud-answer-recovery-v1/summary.json'),v=await this.read('cloud-answer-recovery-v1/verification.json');
  const {summaryHash,...body}=r;check(isHash(summaryHash)&&hash(body)===summaryHash&&v.verified===true&&v.reportHash===r.reportHash
   &&r.version==='go-cloud-output-commit-summary-v1'&&v.newRequests===1&&v.retries===0&&v.measured===true&&v.legal===true
   &&r.originalPrimaryMissingRetained===true&&r.mergeIntoOriginalFrozenScore===false&&r.split==='development'
   &&r.taskId==='acceptance-tt-selfplay-126102-selfplay-43'&&r.score===v.score&&r.exposureUpperCNY===v.exposureUpperCNY);
  check(typeof r.move==='string'&&/^[A-HJ-Z][1-9][0-9]?$/.test(r.move)&&r.thinkingEnabled===false);
  return {id:'cloud-answer-recovery-v1',label:'独立输出恢复诊断（开发题，不并入原评分）',summaryHash,reportHash:r.reportHash,
   taskId:r.taskId,split:r.split,move:r.move,score:value(r.score),legal:true,newRequests:1,retries:0,
   elapsedMs:count(r.elapsedMs),inputTokens:count(r.inputTokens),outputTokens:count(r.outputTokens),
   originalThinkingTokens:count(r.originalThinkingTokens),thinkingEnabled:false,
   costUpperCNY:value(r.costUpperCNY,0,2),exposureUpperCNY:value(r.exposureUpperCNY,0,50),actualChargeCNY:null,
   originalPrimaryMissingRetained:true,mergeIntoOriginalFrozenScore:false,
   exportScope:'safe-diagnostic-projection-no-private-inputs-or-gold',
   limits:['这是一道已暴露开发题的输出提交诊断，不是新的独立样本。','原100K空输出和缺测保留；原协议全局主分仍为35/36。','费用是用量上界，实际账单未知。']};}
 async list(){const reports:any[]=[],diagnostics:any[]=[],pending:string[]=[],invalid:string[]=[],failed:string[]=[];for(const id of ids)try{reports.push(await this.report(id));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){try{await this.read(id+'/failure.json');failed.push(id);}catch(f){if((f as NodeJS.ErrnoException).code==='ENOENT')pending.push(id);else invalid.push(id);}}else invalid.push(id);}
  try{diagnostics.push(await this.recovery());}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')invalid.push('cloud-answer-recovery-v1');}
  return {reports,diagnostics,pending,failed,invalid,formalAcceptancePassed:false};}
}
