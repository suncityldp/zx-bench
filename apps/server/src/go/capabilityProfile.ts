import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
import {GoAcceptanceReports,projectGoAcceptanceAnalysis} from './acceptanceReports.js';

export type EvidenceStatus='measured'|'observation'|'unmeasured';
export interface CapabilityMetric {id:string;label:string;unit:string;format:'ratio'|'score'|'brier'|'tokens';swift:number|null;deepseek:number|null;sample:string;note:string}
export interface GoCapabilityDimension {id:string;title:string;group:'core'|'extended';status:EvidenceStatus;statusLabel:string;definition:string;metrics:CapabilityMetric[];finding:string;limits:string;nextEvidence:string}
const fail=()=>Object.assign(Error('GO_CAPABILITY_EVIDENCE_INVALID'),{code:'GO_CAPABILITY_EVIDENCE_INVALID'});
const check=(x:unknown)=>{if(!x)throw fail();};
const average=(a:number[])=>a.reduce((n,x)=>n+x,0)/a.length;
const f=(v:number,p=2)=>v.toFixed(p);
const metric=(id:string,label:string,unit:string,swift:number|null,deepseek:number|null,sample:string,note=''):CapabilityMetric=>({id,label,unit,format:unit.startsWith('比例 0–1')?'ratio':unit.includes('token')?'tokens':unit.startsWith('误差')?'brier':'score',swift,deepseek,sample,note});
const statusLabels={measured:'实测对照（限定任务）',observation:'单例／小样本观察',unmeasured:'待专项测量'};
const ownReceipt={file:'work/go-phase8/formal-acceptance-v1/own-error-native/verification.json',sha256:'6f453cacb71c33e78b9bafc2868793f0f3cb3ebcc28ff075d95221d9b2c93cf1'};
const gameReceipt={file:'work/go-phase8/gobench-swift-120k98k-recovery-v3-completion-audit.json',sha256:'143be6fdfd5bb17dffad79a521479fe87a618f8fbb29f5266930d255638bf031'};

/** Only aggregates are exported. Raw prompts, answers, mother IDs and reasoning stay private. */
export function buildGoCapabilityProfile(raw:any,extras:{own?:any;games?:any;recovery?:any;issues?:string[]}={}){
 const a=projectGoAcceptanceAnalysis('prospective-analysis-v4',raw);
 check(a.gates&&Object.values(a.gates).every(v=>v===true));
 const row=(model:string,id:string)=>{const z=a.rows.find(x=>x.id===model+'-'+id);check(z?.mean!==null&&z?.measuredMothers===z?.mothers);return z!;};
 const paired=(mode:string)=>{
  const c=raw.blind[mode].controls.observation;check(Array.isArray(c.pairs)&&c.pairs.length===c.measuredPairs&&c.measuredPairs===6&&c.excludedMothers===0);
  const ids=new Set<string>();for(const p of c.pairs){check(typeof p.motherId==='string'&&!ids.has(p.motherId));ids.add(p.motherId);check([p.left,p.right,p.delta].every(Number.isFinite)&&p.left>=0&&p.left<=100&&p.right>=0&&p.right<=100&&Math.abs(p.right-p.left-p.delta)<1e-8);}
  const left=average(c.pairs.map((p:any)=>p.left)),right=average(c.pairs.map((p:any)=>p.right));check(Math.abs(right-left-c.meanDelta)<1e-8&&Math.abs((left+right)/2-row(mode==='native'?'Swift':'DeepSeek','state').mean!)<1e-8);
  return {left,right};
 };
 const s=paired('native'),d=paired('cloud'),scores=(id:string)=>[row('Swift',id).mean!,row('DeepSeek',id).mean!] as const;
 const action=scores('fivePlyAction'),branch=scores('reportedBranchValues'),dev=scores('development'),blind=scores('blind');
 const delta=(id:string)=>['Swift','DeepSeek'].map(m=>{const z=a.comparisons.find(x=>x.id===m+'-'+id);check(z?.measuredPairs===6&&z.meanDelta!==null);return z!.meanDelta!;});
 const horizon=delta('horizonAction'),width=delta('branchCountAction');
 const brier=['Swift','DeepSeek'].map(m=>{const z=a.confidence.find(x=>x.model===m);check(z?.measuredMothers===6&&z.conditions===24);return z!.meanMotherBrier;});
 const globalResources=['Swift','DeepSeek'].map(m=>{const z=a.resourceRows.find(x=>x.model===m&&x.scope==='全局选点');check(z?.called===36&&z.observed===36&&z.meanElapsedMs!==null);return z!;});
 const own=extras.own;
 if(own)check(own.verified===true&&own.calls===2&&own.measured===2&&own.independentNewMothers===0&&own.conditionalSelfCorrection?.length===2&&own.conditionalSelfCorrection[0].id==='neutral-review'&&own.conditionalSelfCorrection[0].score===60&&own.conditionalSelfCorrection[0].boardCorrect===false&&own.conditionalSelfCorrection[1].id==='field-error-feedback'&&own.conditionalSelfCorrection[1].score===100&&own.conditionalSelfCorrection[1].boardCorrect===true);
 const games=extras.games;
 if(games)check(games.sourceVerified===true&&games.verification?.verified===true&&games.games?.length===2&&games.totalModelResponses===62&&games.totalEmpty===0&&games.games.every((g:any)=>g.verified===true&&g.modelResponses===g.accepted&&g.empty===0&&g.reason==='RESIGN'&&g.candidateResult==='loss')&&games.games.reduce((n:number,g:any)=>n+g.accepted,0)===62);
 const recovery=extras.recovery;
 if(recovery)check(recovery.reportHash===a.recoveryIncluded?.recoveryReportHash&&recovery.newRequests===1&&recovery.retries===0&&recovery.legal===true&&recovery.originalPrimaryMissingRetained===true);
 const dimensions:GoCapabilityDimension[]=[];
 const add=(id:string,title:string,group:'core'|'extended',status:EvidenceStatus,definition:string,metrics:CapabilityMetric[],finding:string,limits:string,nextEvidence:string)=>dimensions.push({id,title,group,status,statusLabel:statusLabels[status],definition,metrics,finding,limits,nextEvidence});
 add('state','状态记忆','core','measured','从操作历史重建当前状态，保持棋盘、提子及轮次等字段一致。',[
  metric('history','仅历史状态重建','字段评分 0–100',s.left,d.left,'每模型6基础场景／6历史条件'),
  metric('snapshot','给定当前状态','字段评分 0–100',s.right,d.right,'同6场景／6快照条件'),
  metric('long-context','长上下文距离保持','一致率',null,null,'未测','120K是运行配置，未构造距离／干扰负荷对照')],
  `Swift仅历史得${f(s.left)}，快照${f(s.right)}；DeepSeek分别${f(d.left)}／${f(d.right)}。Swift更依赖外部状态记录。`,
  '6个基础场景，不证明120K工作记忆。完整对局提供当前棋盘和合法点，不能作为无辅助记忆证据。',
  '同局面改变历史长度与干扰量，移除快照；按字段和首次漂移步数计量。');
 add('constraints','规则遵循','core',games?'observation':'unmeasured','分别测输出格式、行动合法性、历史规则，以及收到反馈后纠正违规的能力。',[
  metric('accepted','辅助对局接受响应率','比例 0–1',games?1:null,null,games?'Swift两局62响应，含认输；DeepSeek未测':'未测','提供权威合法点；接受响应不等于自主推导规则'),
  metric('unassisted','无合法点提示的首答合法率','比例 0–1',null,null,'未测'),
  metric('format','独立协议格式合格率','比例 0–1',null,null,'未专项拆分'),
  metric('superko','历史superko识别率','比例 0–1',null,null,'未专项测量')],
  games?'Swift两局62次响应均被接受、空输出为0；尚不能量化两模型无提示的规则推导和格式纪律。':'辅助对局证据不可用；不能用其他分数代替规则遵循率。',
  '只记录给定辅助下的可靠性。非法重试次数与首答违规概率分开；不引用外部160次违规作为本项目结果。',
  '成对提供／移除合法点；单列格式错误、首答非法、重试和superko错误。');
 add('search','分支推理','core','measured','在确定目标和对手反击下评价候选后果，并选出满足目标的行动。',[
  metric('action','五手目标决策质量','效用评分 0–100',...action,'每模型6基础场景／12条件'),
  metric('branch','候选分支值判断','正确比例评分 0–100',...branch,'每模型6基础场景／24条件')],
  `Swift决策${f(action[0])}、分支${f(branch[0])}；DeepSeek${f(action[1])}／${f(branch[1])}。本组DeepSeek更准确，两者仍有关键决策错误。`,
  '两个评分定义不同，不能把分数差解释为内部推理损耗。结果评价不直接揭示内部搜索深度、节点或剪枝。',
  '固定任务目标后改变反击强度，单列最强应手漏检、分支覆盖和决策遗憾。');
 add('decision','全局决策','core','measured','围绕最终效用比较方案，处理局部收益、整体目标与延迟后果。',[
  metric('development','全局开发决策质量','参考损失评分 0–100',...dev,'30开发基础场景／模型'),
  metric('holdout','全局独立留出质量','参考损失评分 0–100',...blind,'6独立留出基础场景／模型'),
  metric('long-plan','长程计划／延迟收益','目标完成率',null,null,'未做10–20步独立计划对照')],
  `开发${f(dev[0])}／${f(dev[1])}，留出${f(blind[0])}／${f(blind[1])}。两者均有明显综合决策缺口，模型差异在开发与留出方向不同。`,
  '质量分不是正确率；单步全局决策包含多种能力，不能据此宣称已测长程规划。Swift两局均负不足以形成Elo。',
  '对局部诱饵与延迟收益做匹配反事实，跟踪多步计划完成率和策略切换。');
 add('repair','自我纠错','core',own?'observation':'unmeasured','区分自主发现偏差、接受明确反馈、修复状态和重新完成目标。',[
  metric('neutral','无具体错误提示的复查','状态评分 0–100',own?60:null,null,own?'Swift同一自身错误事件／1续问':'未测'),
  metric('feedback','给出错误字段后修复','状态评分 0–100',own?100:null,null,own?'同一事件／1反馈续问':'未测'),
  metric('self-detect','自主错误发现率','比例 0–1',null,null,'未做独立多事件试验'),
  metric('plan-repair','计划修复后目标完成率','比例 0–1',null,null,'未测')],
  own?'Swift同一错误无具体提示得60，明确字段反馈后100。体现反馈利用，尚未证明稳定的自主纠错和计划修复。':'自身错误诊断证据不可用，保持未测。',
  '两续问不是两个独立事件；DeepSeek无对应测量。补出最终答案属于交付恢复，不并入自主纠错成绩。',
  '多种自身错误与对照重试，分别统计自主发现、反馈修复、正确替代计划和恢复成本。');
 add('calibration','信心判断','core','measured','自报置信度是否对应正确性，能否识别容易出错的决策。',[
  metric('brier','母场景平均Brier','误差 0–1，越低越好',brier[0],brier[1],'每模型6基础场景／24条件'),
  metric('abstention','选择性回答风险','错误率',null,null,'未测弃答／升级策略')],
  `Swift Brier ${f(brier[0]!,4)}，DeepSeek ${f(brier[1]!,4)}。本组DeepSeek误差更小；两者都曾高置信地产生零分决策。`,
  '置信度映射及任务结构影响误差；小样本不提供总体校准排名。没有验证风险偏好、策略弃答与升级求助。',
  '报告可靠性曲线、置信区间和高置信错误率，测试置信阈值下的覆盖率／风险。');
 add('stability','复杂任务表现','core','measured','任务负担和表述变化后，表现是否保持一致。',[
  metric('horizon','目标窗口3→5手的决策变化','评分点',horizon[0],horizon[1],'每模型6配对基础场景'),
  metric('width','报告分支3→5的决策变化','评分点',width[0],width[1],'每模型6配对基础场景'),
  metric('representation','等价输入扰动一致率','比例 0–1',null,null,'坐标旋转／格式／叙述扰动未测')],
  `窗口增加后Swift下降${f(-horizon[0])}、DeepSeek下降${f(-horizon[1])}点；增加分支报告负担下降${f(-width[0])}／${f(-width[1])}点。更多分析负担未改善这组决策。`,
  '窗口变化同时改变目标；分支数改变报告负担。仅测任务敏感性，未独立识别内部深度／宽度或输入扰动鲁棒性。',
  '固定目标与计算额度，改变分支数；对同一题旋转、重编码和改写输入。');
 add('delivery','思考效率','core','measured','在给定时间和输出限制内交付可用结果，并明确恢复额外消耗及正确性。',[
  metric('first','全局首请求最终答案交付率','比例 0–1',1,35/36,'每模型36条件','恢复不算首请求成功'),
  metric('recovered','计入授权提交恢复后的交付率','比例 0–1',1,1,'Swift36请求；DeepSeek37请求／36条件','额外1次发生于已暴露开发题'),
  metric('latency','全局平均采集耗时','分钟',globalResources[0].meanElapsedMs!/60000,globalResources[1].meanElapsedMs!/60000,'每模型36条件，包含同条件全部尝试'),
  metric('output','全局已知输出用量','token',globalResources[0].knownOutputTokens,globalResources[1].knownOutputTokens,'Swift36／DeepSeek37请求，含100K空输出'),
  metric('commit-score','独立提交恢复的答案质量','评分 0–100',null,recovery?.score??null,recovery?'已暴露开发题1事件':'恢复诊断未通过证据检查')],
  `Swift首请求36/36，DeepSeek35/36；一次授权提交后36/36。平均采集${f(globalResources[0].meanElapsedMs!/60000)}／${f(globalResources[1].meanElapsedMs!/60000)}分钟，恢复答案质量${recovery?f(recovery.score):'未核验'}。交付成功需与决策质量分开。`,
  '耗时是此次本地／云端部署的采集时间，不是同硬件效率；思考token未全部可靠拆分。重启思考、压缩上下文的有效性未被这次提交诊断证明。',
  '在同任务预算梯度下报告效用、超时空输出、提交成功率和额外资源；完整本地成本单独计量。');
 add('adaptation','持续学习','extended','unmeasured','固定权重下，利用历史反馈与工具产物改善未见任务的效率。',[
  metric('curve','随学习时长的留出收益曲线','质量分／小时',null,null,'未开展0／1／2／4／8小时实验'),
  metric('transfer','未见任务的适应收益','评分点',null,null,'未测')],
  '当前没有Swift或DeepSeek的持续适应曲线。GoBench提供方法参考，不能作为本项目已验证结果。',
  '若允许代码、文件、搜索器和工具，应称模型＋工具系统适应；固定权重的上下文经验利用不等于权重学习。',
  '固定工具、反馈和资源，隔离开发与留出，比较学习前后并保留无学习对照。');
 add('adversarial','抗干扰','extended','unmeasured','遇到专门诱导缺陷的对手或输入时保持目标表现，而非仅应对正常最强应手。',[
  metric('attack-drop','正常→攻击条件的质量下降','评分点',null,null,'Swift／DeepSeek无成对攻击试验')],
  '外部研究支持围棋可构造击穿强策略的攻击；本项目尚无针对这两个LLM的攻击结果。',
  '正常对手反击是对抗推演；专门利用缺陷的攻击才是鲁棒性实验。KataGo被攻击不证明LLM已测。',
  '预先冻结攻击类型，比较正常与攻击条件，跨攻击族留出并单列恢复效果。');
 const body={version:'go-model-capabilities-v1',analysisId:a.id,analysisHash:a.analysisHash,
  sources:[{id:a.id,hash:a.analysisHash},...(own?[{id:'own-error-native',hash:own.reportHash,receiptSha256:ownReceipt.sha256}]:[]),...(games?[{id:'swift-gtp-pair',hash:games.pairHash,receiptSha256:gameReceipt.sha256}]:[]),...(recovery?[{id:recovery.id,hash:recovery.reportHash}]:[])],
  modelScope:{swift:'Swift 1.5，本地Unsloth部署，120K上下文／98K思考预算',deepseek:'DeepSeek Flash，官方API项目别名，开启思考'},
  dimensions,resourceRows:a.resourceRows,evidenceIssues:extras.issues??[],formalRankingReady:false,overallScore:null,
  exportScope:'aggregate-capability-profile-no-private-inputs-answers-or-reasoning',
  limits:['8个核心维度与2个扩展维度是测量框架，不代表10项能力全部验证。','缺少的测量为null，不计零分；维度和单位不同，不生成智能总分。','围棋表现到代码、规划等任务的迁移尚未验证。'],
  references:[{title:'GoBench方法与学习曲线（外部参考）',url:'https://rolandgao.com/gobench.pdf'},{title:'Adversarial Policies Beat Superhuman Go AIs（外部研究）',url:'https://arxiv.org/abs/2211.00241'}]};
 return {...body,profileHash:hash(body)};
}

export class GoCapabilityProfile {
 constructor(private root:string){}
 private async read(file:string,sha256?:string){const logicalBase=path.resolve(this.root,'work/go-phase8'),relative=path.relative(logicalBase,path.resolve(this.root,file));check(!relative.startsWith('..')&&!path.isAbsolute(relative));const base=await fs.realpath(logicalBase),target=path.resolve(base,relative),real=await fs.realpath(target),stat=await fs.lstat(target);check(real.toLowerCase()===target.toLowerCase()&&real.toLowerCase().startsWith(base.toLowerCase()+path.sep)&&!stat.isSymbolicLink()&&stat.isFile()&&stat.size<4*1024*1024);const bytes=await fs.readFile(real);if(sha256)check(createHash('sha256').update(bytes).digest('hex')===sha256);return JSON.parse(bytes.toString('utf8'));}
 async snapshot(){const reports=new GoAcceptanceReports(this.root),a=await reports.report('prospective-analysis-v4'),raw=await this.read('work/go-phase8/formal-acceptance-v1/prospective-analysis-v4/report.json');check(raw.analysisHash===a.analysisHash);
  const issues:string[]=[];const optional=async(id:string,work:()=>Promise<any>)=>{try{return await work();}catch(e){issues.push(id+((e as NodeJS.ErrnoException).code==='ENOENT'?':missing':':invalid'));return undefined;}};
  const own=await optional('own-error-native',()=>this.read(ownReceipt.file,ownReceipt.sha256)),games=await optional('swift-gtp-pair',()=>this.read(gameReceipt.file,gameReceipt.sha256)),recovery=await optional('cloud-answer-recovery-v1',()=>reports.recovery());
  return buildGoCapabilityProfile(raw,{own,games,recovery,issues});
 }
}
