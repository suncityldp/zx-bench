import fs from 'node:fs/promises';
import path from 'node:path';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const integer=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0?Number(v):null;
const score=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100?v:null;
/** Read progress only. Never loads private corpora, prompts, gold, answers or credentials. */
export class GoAcceptanceStatus {
 constructor(private root:string){}
 private async read(relative:string){const base=path.resolve(this.root,'work/go-phase8/formal-acceptance-v1'),file=path.resolve(base,relative);
  try{const realBase=await fs.realpath(base),real=await fs.realpath(file);if(!real.toLowerCase().startsWith(realBase.toLowerCase()+path.sep)||path.relative(realBase,real).toLowerCase()!==path.normalize(relative).toLowerCase())throw Error('GO_ACCEPTANCE_PATH');
   const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>512000)throw Error('GO_ACCEPTANCE_FILE');return JSON.parse(await fs.readFile(file,'utf8'));}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 private async completion(){
  try{
   const amended=await this.read('final-acceptance-v2.json');
   if(amended){const {auditHash,...body}=amended;
    const expected=['prospective-analysis-v4/verification.json','tt-calibration-v4-cloud-recovered/verification.json',
     'current-version-scope-v2.json','final-delivery-closure-v1.json','cloud-answer-recovery-v1/verification.json','final-ui-export-v2.json'];
    if(amended.version!=='go-current-version-final-acceptance-v2'||hash(body)!==auditHash||amended.currentVersionAccepted!==true
     ||amended.formalAcceptancePassed!==false||amended.formalRankingReady!==false||amended.goBenchComparable!==false
     ||amended.originalProtocolAccepted!==false||!amended.originalPrimaryMissingRetained
     ||amended.conditions!==36||amended.requests!==37||amended.recoveryRequests!==1
     ||amended.requirements?.length!==10||amended.requirements.some((x:any)=>x.completed!==true)
     ||hash(amended.completionEvidence?.map((x:any)=>x.file))!==hash(expected))throw Error('GO_RECOVERED_COMPLETION_INVALID');
    const records:any[]=[];for(const e of amended.completionEvidence){const v=await this.read(e.file);if(!v||hash(v)!==e.digest)throw Error('GO_RECOVERED_EVIDENCE_CHANGED');records.push(v);}
    const [stats,derived,scope,prior,recovery,ui]=records;
    const {scopeHash,...scopeBody}=scope,{auditHash:priorHash,...priorBody}=prior;
    if(!stats.verified||stats.analysisHash!==amended.analysisHash||Object.keys(stats.gates).length!==4||!Object.values(stats.gates).every(x=>x===true)
     ||!derived.verified||derived.conditions!==36||derived.measured!==36||derived.missing?.length!==0||derived.requests!==37
     ||derived.recoveryRequests!==1||derived.originalMeasured!==35||derived.originalMissing?.length!==1
     ||derived.originalMissing[0]!=='acceptance-tt-selfplay-126102-selfplay-43'||!derived.originalPrimaryMissingRetained
     ||scopeHash!==amended.scopeHash||hash(scopeBody)!==scopeHash||stats.scopeHash!==scopeHash||derived.scopeHash!==scopeHash
     ||scope.originalRequests!==36||scope.recoveryRequests!==1||scope.amendedRequests!==37||scope.newModelCallsAuthorized!==0
     ||hash(priorBody)!==priorHash||priorHash!==amended.priorClosureHash||scope.originalClosureHash!==priorHash||prior.currentVersionAccepted!==false
     ||!recovery.verified||!recovery.measured||!recovery.legal||recovery.newRequests!==1||recovery.retries!==0
     ||derived.recoveryReportHash!==recovery.reportHash||scope.recoveryReportHash!==recovery.reportHash
     ||!ui.actualUiChecked||ui.actualUiResourceRows!==4||ui.analysisHash!==amended.analysisHash||ui.listStatus!==200||ui.exportStatus!==200||!ui.privateDataExcluded)throw Error('GO_RECOVERED_COMPLETION_INVALID');
    for(const e of prior.completionEvidence){const v=await this.read(e.file);if(!v||hash(v)!==e.digest)throw Error('GO_RECOVERED_PRIOR_CHANGED');}
    return {status:'completed-with-recovery',deliveryCompleted:true,currentVersionAccepted:true,auditHash,analysisHash:amended.analysisHash,
     completedAt:amended.at,primaryMeasured:36,primaryPlanned:36,requests:37,recoveryRequests:1,
     originalProtocolMeasured:35,originalProtocolAccepted:false,originalPrimaryMissingRetained:true,formalRankingReady:false,goBenchComparable:false};
   }
   const closed=await this.read('final-delivery-closure-v1.json');
   if(closed){const {auditHash,...body}=closed;
    const expected=['prospective-analysis-v3/verification.json','tt-calibration-v3-cloud-supplement/verification.json',
     'tt-calibration-v2-native/verification.json','blind-v3-native/verification.json','blind-v3-cloud/verification.json',
     'cloud-answer-recovery-v1/verification.json','cloud-answer-recovery-v1/summary.json','final-ui-export-v1.json'];
    if(closed.version!=='go-final-delivery-closure-v1'||hash(body)!==auditHash||closed.deliveryCompleted!==true
     ||closed.currentVersionAccepted!==false||closed.formalAcceptancePassed!==false||closed.formalRankingReady!==false||closed.goBenchComparable!==false
     ||closed.originalPrimaryMissingRetained!==true||closed.mergeIntoOriginalFrozenScore!==false
     ||!Array.isArray(closed.requirements)||closed.requirements.length!==10
     ||closed.requirements.filter((x:any)=>x.completed===false).length!==2
     ||hash(closed.completionEvidence?.map((x:any)=>x.file))!==hash(expected))throw Error('GO_CLOSURE_INVALID');
    const records:any[]=[];for(const e of closed.completionEvidence){const v=await this.read(e.file);if(!v||hash(v)!==e.digest)throw Error('GO_CLOSURE_CHANGED');records.push(v);}
    const [v,cloud,native,bn,bc,recovery,summary,ui]=records;
    if(!v.verified||v.analysisHash!==closed.analysisHash||v.gates.fullGlobalPrimaryScores!==false
     ||!v.gates.fullBlindPrimaryScores||!v.gates.qualifiedBlindBothHorizons||!v.gates.wholeBoardSourceQuota
     ||!cloud.verified||cloud.conditions!==36||cloud.measured!==35||cloud.missing?.length!==1
     ||cloud.missing[0]!=='acceptance-tt-selfplay-126102-selfplay-43'||cloud.totalCloudCalls!==36
     ||[native,bn,bc].some(x=>!x.verified||x.measured!==36||x.conditions!==36||x.missing?.length!==0)
     ||!recovery.verified||!recovery.measured||!recovery.legal||recovery.newRequests!==1||recovery.retries!==0
     ||!recovery.originalPrimaryMissingRetained||summary.reportHash!==recovery.reportHash||summary.mergeIntoOriginalFrozenScore!==false
     ||!ui.actualUiChecked||ui.actualUiResourceRows!==4||ui.analysisHash!==closed.analysisHash||ui.listStatus!==200
     ||ui.exportStatus!==200||ui.diagnosticExportStatus!==200||!ui.privateDataExcluded)throw Error('GO_CLOSURE_INVALID');
    return {status:'closed-with-limitation',deliveryCompleted:true,currentVersionAccepted:false,auditHash,analysisHash:closed.analysisHash,
     completedAt:closed.at,primaryMeasured:35,primaryPlanned:36,recoveryMeasuredSeparately:1,
     originalPrimaryMissingRetained:true,formalRankingReady:false,goBenchComparable:false};
   }
   const a=await this.read('final-acceptance-v1.json');if(!a)return {status:'pending',currentVersionAccepted:false};
   const {auditHash,...body}=a;
   if(a.version!=='go-current-version-final-acceptance-v1'||hash(body)!==auditHash||a.currentVersionAccepted!==true
    ||a.formalRankingReady!==false||a.goBenchComparable!==false||a.formalAcceptancePassed!==false
    ||!Array.isArray(a.requirements)||a.requirements.length!==10||a.requirements.some((x:any)=>x.completed!==true)
    ||!Array.isArray(a.completionEvidence)||a.completionEvidence.length!==6)throw Error('GO_COMPLETION_INVALID');
   const expected=['prospective-analysis-v3/verification.json','tt-calibration-v3-cloud-supplement/verification.json',
    'tt-calibration-v2-native/verification.json','blind-v3-native/verification.json','blind-v3-cloud/verification.json','final-ui-export-v1.json'];
   if(hash(a.completionEvidence.map((x:any)=>x.file))!==hash(expected))throw Error('GO_COMPLETION_INVALID');
   const records:any[]=[];for(const e of a.completionEvidence){const v=await this.read(e.file);if(!v||hash(v)!==e.digest)throw Error('GO_COMPLETION_EVIDENCE_CHANGED');records.push(v);}
   const [v,cloud,native,bn,bc,ui]=records;
   if(v.analysisHash!==a.analysisHash||!v.verified||Object.keys(v.gates).length!==4||!Object.values(v.gates).every(x=>x===true)
    ||[cloud,native,bn,bc].some(x=>!x.verified||x.conditions!==36||x.measured!==36||!Array.isArray(x.missing)||x.missing.length)
    ||cloud.calls!==28||cloud.reusedCalls!==8||cloud.totalCloudCalls!==36||cloud.stopReason!==null
    ||!ui.actualUiChecked||ui.actualUiResourceRows!==4||ui.analysisHash!==a.analysisHash||ui.listStatus!==200||ui.exportStatus!==200||!ui.privateDataExcluded)throw Error('GO_COMPLETION_INVALID');
   return {status:'completed',currentVersionAccepted:true,auditHash,analysisHash:a.analysisHash,completedAt:a.at,
    scope:'current-version-independent-go-experiment',formalRankingReady:false,goBenchComparable:false};
  }catch{return {status:'invalid',currentVersionAccepted:false};}
 }
 async snapshot(){const jobs:Array<Record<string,unknown>>=[];
  for(const [id,label] of [['renewal-full-native','Swift 开发题包完整校准'],['renewal-cloud-supplement','DeepSeek 开发题包完整校准'],['blind-native','Swift 留出与对照'],['blind-cloud','DeepSeek 留出与对照'],['own-error-native','Swift 自身错误续问'],['blind-v3-native','Swift 两小时新版留出'],['blind-v3-cloud','DeepSeek 两小时新版留出'],['tt-calibration-native','Swift 全局校准 v1'],['tt-calibration-cloud','DeepSeek 全局校准 v1'],['tt-calibration-v2-native','Swift 补齐后全局校准'],['tt-calibration-v2-cloud','DeepSeek 补齐后全局校准'],['tt-calibration-v3-cloud-supplement','DeepSeek 仅补未调用的全局条件']]){
   const p=await this.read(id+'/progress.json'),v=await this.read(id+'/verification.json'),failure=await this.read(id+'/failure.json'),collection=id.startsWith('tt-calibration-')?await this.read(id+'/collection-verification.json'):null;
   if(!p&&!v&&!failure)continue;const completed=Array.isArray(p?.completed)?p.completed:[],safe=completed.map((x:any)=>({id:typeof x.id==='string'?x.id:null,score:score(x.score),branchScore:score(x.branchScore)}));
   const allowed=new Set(['running','completed','stopped','waiting-for-prior-worker','waiting-for-prior-grading','waiting-for-local-source-engine-to-close','collecting','awaiting-engine-grading']);
   const planned=id.startsWith('renewal')?42:id==='own-error-native'?2:36,observed=collection?.verified===true&&integer(collection.conditions)===planned&&integer(collection.observed)!==null&&collection.observed<=planned?integer(collection.observed):null;
   jobs.push({id,label,status:failure?'failed':v?.stopReason||observed!==null&&observed<planned?'stopped':v?'completed':allowed.has(p?.status)?p.status:'unknown',planned,
    measured:integer(v?.measured)??safe.filter((x:any)=>x.score!==null).length,completed:observed??integer(v?.conditions)??integer(p?.completed)??safe.length,calls:integer(v?.newCalls??v?.calls??p?.newCalls??p?.calls),
    branchMeasured:safe.filter((x:any)=>x.branchScore!==null).length,actionUnmeasured:safe.filter((x:any)=>x.score===null&&x.branchScore!==null).length,
    reused:integer(v?.reused??v?.reusedCalls??p?.reusedCalls),missing:Array.isArray(v?.missing)?v.missing.length:null,lastTask:typeof p?.id==='string'?p.id:null,
    generationObservable:!id.includes('cloud')||id==='blind-v3-cloud'||id.startsWith('tt-calibration-'),reasoningChars:integer(p?.progress?.reasoningChars),answerChars:integer(p?.progress?.answerChars),lastGeneratedAt:typeof p?.progress?.lastGeneratedAt==='string'?p.progress.lastGeneratedAt:null,
    currentScores:safe,reason:typeof failure?.reason==='string'&&/^[A-Z0-9_]+$/.test(failure.reason)?failure.reason:null});}
  const recovered=await this.read('tt-calibration-v4-cloud-recovered/verification.json');
  if(recovered?.verified&&recovered.conditions===36&&recovered.measured===36&&recovered.requests===37&&recovered.recoveryRequests===1)
   jobs.push({id:'tt-calibration-v4-cloud-recovered',label:'DeepSeek 本版全局结果（含1次恢复，计入37请求）',status:'completed',planned:36,
    measured:36,completed:36,calls:37,reused:36,missing:0,generationObservable:true,currentScores:[]});
  const pool=await this.read('pool/progress.json'),blind=await this.read('blind-pack-v3/summary.json')??await this.read('blind-pack-v2/summary.json'),latestStrength=await this.read('tt-source-v2/progress.json')??await this.read('tt-source-v1/progress.json'),strength=latestStrength??await this.read('strength-source-attempt2/progress.json'),strengthReceipt=await this.read('strength-source-attempt2.log.receipt.json');
  const pipeline:Array<Record<string,unknown>>=[];
  for(const [id,label] of [['tt-source-queue','全局题源排队 v1'],['tt-source-v1','GoBench 全局题源 v1'],['tt-source-v2','复用合格源并补齐开发配额'],['lookahead-v3','两端可区分的新有限目标题源'],['human-supplement','合法扰动人类派生题源'],['blind-pack-v3-queue','新版合格留出包冻结'],['rating-bridge','历史对手评级桥接'],['cohort-analysis','配对离线统计'],['tt-calibration-grading','全局离线评分 v1'],['prospective-analysis','新版校准统计 v1'],['tt-calibration-v2-grading','补齐后两模型全局离线评分'],['prospective-analysis-v2','补齐后新版留出与全局校准统计'],['tt-calibration-v3-grading','仅评分新补充的全局回答'],['prospective-analysis-v3','云端补齐后的完整配对统计']]){
   const p=await this.read(id+'/progress.json'),v=await this.read(id+'/verification.json'),f=await this.read(id+'/failure.json');if(!p&&!v&&!f)continue;
   const allowed=new Set(['waiting-for-local-model-cohorts','starting-source','screening-human','selfplay','completed','quota-unfilled','screening','waiting-for-own-error-study','calibrating','waiting-for-cohorts','waiting-for-prior-source','screening-human-variants','waiting-for-human-source','waiting-for-prior-worker','grading']);
   pipeline.push({id,label,status:f?'failed':allowed.has(p?.status)?p.status:'unknown',development:integer(p?.counts?.development??v?.counts?.development),blind:integer(p?.counts?.blind??v?.counts?.blind),
    human:integer(p?.counts?.['human-derived-setup']??p?.human),procedural:integer(p?.counts?.['procedural-setup']),games:integer(p?.games),pairs:integer(p?.pairs),modelCalls:0});}
  const completion=await this.completion();
  return {version:'go-acceptance-status-v1',at:new Date().toISOString(),formalAcceptancePassed:false,currentVersionAccepted:completion.currentVersionAccepted,completion,goBenchComparable:false,jobs,pipeline,
   pool:{games:integer(pool?.games),pairs:integer(pool?.pairs),status:pool?.status==='completed'?'completed':'pending',preciseEloValidated:false},
   blind:{mothers:integer(blind?.mothers),conditions:integer(blind?.conditions),parentUnits:integer(blind?.independentParentUnits),candidateCallsAtFreeze:integer(blind?.candidateCallsAtFreeze)},
   strength:{qualifiedDevelopment:integer(strength?.counts?.development),qualifiedBlind:integer(strength?.counts?.blind),plannedDevelopment:30,plannedBlind:6,
    status:latestStrength?(['waiting-for-local-model-cohorts','screening-human','selfplay','quota-unfilled','completed'].includes(latestStrength.status)?latestStrength.status:'unknown'):(strengthReceipt?.exitCode===1?'quota-unfilled':strengthReceipt?.exitCode===0?'completed':'pending')},
   limits:[completion.currentVersionAccepted?'当前实验版本验收完成；正式综合榜与官网可比 Elo 未准入。':'当前实验版本验收尚未完成。','各变体按母场景配对，不增加独立样本数。','三手对照中不可区分的动作不计满分；分支值按独立轴评分。','五手精确目标任务不证明二十手规划或通用智能体迁移。','对手池为部分 GoBench 网络；Elo 区间仍需校准。']};
 }
}
