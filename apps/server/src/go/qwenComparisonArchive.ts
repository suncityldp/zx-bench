import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const check=(ok:unknown)=>{if(!ok)throw Object.assign(Error('GO_QWEN_EVIDENCE_INVALID'),{code:'GO_QWEN_EVIDENCE_INVALID'});};
const verify=(value:any,key:string)=>{const {[key]:digest,...body}=value;check(digest===hash(body));};
const models=['qwen3.8-flash','qwen3.8-max'];
const mean=(values:number[])=>values.length?values.reduce((n,x)=>n+x,0)/values.length:null;
/** Explicit projection only: no private task, answer, working notes or credential export. */
export function projectQwenSummary(summary:any){
 check(summary.status==='audited'&&summary.formalRankingReady===false&&summary.overallScore===null);
 check(summary.strata.length===2&&summary.perTask.length===72);
 const strata=models.map(model=>{const row=summary.strata.find((x:any)=>x.model===model);check(row?.conditions===36);
  return {model,conditions:36,delivered:row.delivered,legal:row.legal,illegal:row.illegal,measured:row.measured,missing:row.missing,meanScore:row.meanScore,
   meanLatencyMs:row.meanLatencyMs,maximumLatencyMs:row.maximumLatencyMs,actualRequests:row.actualRequests,commits:row.commits,
   providerInput:row.providerInput,providerOutput:row.providerOutput,estimatedOutput:row.estimatedOutput,unknownProviderUsageRequests:row.unknownProviderUsageRequests};});
 const perTask=summary.perTask.map((row:any)=>{check(models.includes(row.model));return {model:row.model,sourceConditionId:row.sourceConditionId,score:row.score,legal:row.legal,reason:row.reason,elapsedMs:row.elapsedMs};});
 return {strata,perTask,qwenActualRequests:summary.qwenActualRequests,cumulativeRequests:summary.cumulativeRequests,qwenMissingResults:summary.qwenMissingResults,
  priorDeepSeekInterruptedRequests:2,cashExposureUpperCNY:summary.cashExposureUpperCNY,cashCapCNY:250,actualInvoiceCNY:null,quotaRemaining:null,formalRankingReady:false,overallScore:null,
  summaryHash:summary.summaryHash,reportHash:summary.reportHash,collectionHash:summary.collectionHash,asOf:summary.at};
}
export class GoQwenComparisonArchive{
 constructor(private root:string){}
 private async read(name:string){return JSON.parse(await fs.readFile(path.join(this.root,name),'utf8'));}
 private async optional(name:string){try{return await this.read(name);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 async list(){
  const base='work/go-improvement-v1/qwen-comparison-v2/',oldBase='work/go-improvement-v1/qwen-comparison-v1/';
  const plan=await this.optional(base+'plan.private.json');
  if(!plan)return {version:'go-qwen-view-v1',status:'unmeasured',completed:0,planned:72,measurements:null,overallScore:null,formalRankingReady:false};
  verify(plan,'planHash');const original=await this.read(oldBase+'plan.private.json');verify(original,'planHash');check(plan.originalPlanHash===original.planHash);
  for(const source of [...original.sources,...plan.sources])check(hash(await fs.readFile(source.file,'utf8'))===source.hash);
  const oldReceipt=await this.read(oldBase+'pipeline.log.receipt.json');check(hash(oldReceipt)===plan.oldReceiptHash&&oldReceipt.exitCode===1);
  const oldLedger=(await fs.readFile(path.join(this.root,oldBase+'quota.jsonl'),'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  // The frozen v1 verifier marks closed intents in memory before v2 hashes them.
  // Verify the raw chain first, then reproduce that binding without editing files.
  let oldPrevious=null;const oldIntents=new Map<string,any>();
  for(const row of oldLedger){verify(row,'rowHash');check(row.planHash===original.planHash&&row.previous===oldPrevious);oldPrevious=row.rowHash;
   if(row.kind==='intent'){check(!oldIntents.has(row.requestId));oldIntents.set(row.requestId,row);}
   else {check(row.kind==='closed'&&oldIntents.has(row.requestId)&&!oldIntents.get(row.requestId).closed);oldIntents.get(row.requestId).closed=true;}}
  check(hash(oldLedger)===plan.oldLedgerHash);
  let rows:any[]=[];try{rows=(await fs.readFile(path.join(this.root,base+'quota.jsonl'),'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  let previous=null;const ids=new Set<string>(),closedIds=new Set<string>();
  for(const row of rows){verify(row,'rowHash');check(row.planHash===plan.planHash&&row.previous===previous);previous=row.rowHash;
   if(row.kind==='intent'){check(!ids.has(row.requestId));ids.add(row.requestId);}else {check(row.kind==='closed'&&ids.has(row.requestId)&&!closedIds.has(row.requestId));closedIds.add(row.requestId);}}
  check(ids.size<=72&&138+ids.size<=210);
  const progress=await this.optional(base+'progress.json'),receipt=await this.optional(base+'pipeline.log.receipt.json'),failure=await this.optional(base+'failure.json');
  check(Number.isSafeInteger(progress?.completed)&&progress.completed>=31&&progress.completed<=72);
  const status=receipt?.exitCode!==undefined&&receipt.exitCode!==0?'failed':progress.status==='audited'?'audit-pending':progress.status;
  const view:any={version:'go-qwen-view-v1',status,completed:progress.completed,planned:72,reused:31,newRequests:ids.size,cumulativeRequests:138+ids.size,
   failure:failure?String(failure.reason).match(/^[A-Z0-9_]+$/)?.[0]??'GO_QWEN_FAILED':null,measurements:null,overallScore:null,formalRankingReady:false,
   notes:['Flash与Max各36个相同全局决策题；难度1易／5中／30难，已暴露题集。','中断、截断和未测保留缺测；缺测不计负局。','历史DeepSeek结果分渠道、非同期；不作严格因果排名。','规则纠错、完整对局与持续学习尚未测量。']};
  // A producer's progress marker alone cannot release scores, even if it says audited.
  if(!receipt||receipt.exitCode!==0)return view;
  const log=await fs.readFile(path.join(this.root,base+'pipeline.log'));check(receipt.sha256===createHash('sha256').update(log).digest('hex'));
  const [audit,summary,report,col,resources]=await Promise.all(['audit.json','summary.public.json','report.private.json','collection.private.json','resource-ledger.reviewed.json'].map(name=>this.read(base+name)));
  verify(summary,'summaryHash');verify(report,'reportHash');verify(col,'collectionHash');
  check(audit.verified===true&&audit.gradeReplay===true&&audit.missingReissued===false&&audit.unknownProviderUsageRetained===true&&audit.conditions===72);
  check(audit.planHash===plan.planHash&&summary.planHash===plan.planHash&&col.planHash===plan.planHash&&report.planHash===plan.planHash);
  check(audit.summaryHash===summary.summaryHash&&audit.reportHash===report.reportHash&&summary.reportHash===report.reportHash&&report.collectionHash===col.collectionHash&&summary.collectionHash===col.collectionHash);
  check(col.results.length===72&&report.results.length===72&&col.stopReason===null&&resources.issuedRequests===31+ids.size&&resources.requests.length===resources.issuedRequests);
  check(summary.qwenActualRequests===resources.issuedRequests&&summary.cumulativeRequests===107+resources.issuedRequests&&summary.cumulativeRequests<=210);
  const oldCol=await this.read(oldBase+'collection.private.json');verify(oldCol,'collectionHash');check(oldCol.collectionHash===plan.reusedCollectionHash&&hash(col.results.slice(0,31))===hash(oldCol.results));
  const resourceRows=[...oldLedger.filter((x:any)=>x.kind==='intent'),...rows.filter((x:any)=>x.kind==='intent')];
  check(new Set(resourceRows.map((x:any)=>x.requestId)).size===resourceRows.length&&resourceRows.length===resources.requests.length);
  for(const item of resources.requests){const intent=resourceRows.find((x:any)=>x.requestId===item.requestId);check(intent&&intent.model===item.model&&intent.phase===item.phase);
   const ledger=oldLedger.some((x:any)=>x.requestId===item.requestId)?oldLedger:rows,closed=ledger.find((x:any)=>x.kind==='closed'&&x.requestId===item.requestId);
   check(item.closed===!!closed);if(closed){check(item.usageSource===closed.usage?.source);check(item.providerInput===(closed.usage?.source==='provider'?closed.usage.inputTokens:null));check(item.providerOutput===(closed.usage?.source==='provider'?closed.usage.outputTokens:null));check(item.estimatedOutput===(closed.usage?.source==='estimated'?closed.usage.outputTokens:null));}
   check(item.providerUsageUnknown===(item.usageSource!=='provider')&&item.inputUnknown===(item.usageSource!=='provider'));}
  for(const [i,x] of report.results.entries()){const condition=original.conditions[i],raw=col.results[i];check(x.id===condition.id&&x.id===raw.id&&hash(x.output)===hash(raw.output));
   const projected=summary.perTask[i];check(projected.model===x.modelId&&projected.sourceConditionId===x.sourceConditionId&&projected.score===x.grade.score&&projected.legal===x.grade.legal&&projected.elapsedMs===x.resources.elapsedMs);}
  for(const model of models){const xs=report.results.filter((x:any)=>x.modelId===model),rs=resources.requests.filter((x:any)=>x.model===model),row=summary.strata.find((x:any)=>x.model===model),gs=xs.filter((x:any)=>x.grade.score!==null);
   check(xs.length===36&&row.delivered===xs.filter((x:any)=>x.output).length&&row.measured===gs.length&&row.missing===36-gs.length&&row.meanScore===mean(gs.map((x:any)=>x.grade.score)));
   check(row.legal===xs.filter((x:any)=>x.grade.legal===true).length&&row.illegal===xs.filter((x:any)=>x.grade.legal===false).length);
   check(row.actualRequests===rs.length&&row.commits===rs.filter((x:any)=>x.phase==='commit').length&&row.providerInput===rs.reduce((n:number,x:any)=>n+(x.providerInput??0),0)&&row.providerOutput===rs.reduce((n:number,x:any)=>n+(x.providerOutput??0),0)&&row.estimatedOutput===rs.reduce((n:number,x:any)=>n+(x.estimatedOutput??0),0)&&row.unknownProviderUsageRequests===rs.filter((x:any)=>x.providerUsageUnknown).length);}
  return {...view,status:'audited',completed:72,measurements:projectQwenSummary(summary)};
 }
}
