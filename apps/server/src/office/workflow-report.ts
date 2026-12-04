import type { OfficeWorkflowRun } from '@zxbench/types';
import { scoreOfficeDelivery } from '@zxbench/core';

const decisions:Record<string,string>={pass:'通过',fail:'发现问题',review_required:'待复核',unmeasured:'未测',invalid_measurement:'无效测量'};
const statuses:Record<OfficeWorkflowRun['status'],string>={preparing:'准备中',prepared:'已准备',preparation_failed:'准备失败',running:'已登记执行',
  sealing:'封存中',collection_failed:'收件失败',evaluation_failed:'机器验收失败',evaluated:'首次机器验收完成',abandoned:'已结束登记'};
const escape=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export function officeWorkflowReport(runs:OfficeWorkflowRun[]) {
  const rows=runs.map(run=>{
    const events=run.events as (OfficeWorkflowRun['events'][number]&{monotonicNs:number})[];
    const active=new Map<string,number>();
    let permissionWaitSeconds=0,dependencySetupSeconds=0;
    for(const event of events){
      if(['permission_requested','dependency_setup_started'].includes(event.event))active.set(event.event,event.monotonicNs);
      const start=event.event==='permission_resolved'?'permission_requested':event.event==='dependency_setup_finished'?'dependency_setup_started':null;
      if(start){
        const seconds=(event.monotonicNs-active.get(start)!)/1e9;
        if(start==='permission_requested')permissionWaitSeconds+=seconds;else dependencySetupSeconds+=seconds;
        active.delete(start);
      }
    }
    const requirements = run.acceptanceSummary?.requirements ?? run.evaluation?.requirements.map(
      item => ({requirementId:item.id,decision:item.decision})) ?? [];
    const deliveryScore = scoreOfficeDelivery(requirements);
    return {...run,deliveryScore,cost:{observedIntervalSeconds:events.length?(events.at(-1)!.monotonicNs-events[0].monotonicNs)/1e9:null,
      permissionWaitSeconds,dependencySetupSeconds,operatorInterventions:events.filter(e=>e.event==='operator_intervention').length,
      unclosedIntervals:[...active.keys()],humanActiveSeconds:null,productCost:null},
      requirementDecisions:(run.evaluation?.requirements??[]).map(item=>({
        id:item.id,description:item.description??item.kind,kind:item.kind,firstMachineDecision:item.decision,
        operatorReview:run.reviewSummary?.requirements.find(r=>r.requirementId===item.id)??null,
        effective:run.acceptanceSummary?.requirements.find(r=>r.requirementId===item.id)??null,
      }))};
  });
  const count=(values:string[])=>Object.fromEntries([...new Set(values)].map(v=>[v,values.filter(x=>x===v).length]));
  return {schemaVersion:1,purpose:'office-managed-workflow-recorded-report',createdAt:new Date().toISOString(),
    counts:{allAttempts:rows.length,cases:new Set(rows.map(r=>r.caseId)).size,byStatus:count(rows.map(r=>r.status)),
      byProduct:count(rows.map(r=>r.product)),byProvenance:count(rows.map(r=>r.provenance)),
      withFirstEvaluation:rows.filter(r=>r.evaluation).length,withoutFirstEvaluation:rows.filter(r=>!r.evaluation).length,
      firstMachineDecisions:count(rows.map(r=>r.evaluation?.overallAcceptance??'unmeasured')),
      operatorReviewDecisions:count(rows.map(r=>r.reviewSummary?.decision??'unmeasured')),
      effectiveAcceptanceDecisions:count(rows.map(r=>r.acceptanceSummary?.decision??'unmeasured'))},
    runs:rows,formalEligible:false,productRankingComputed:false,
    scope:'Existing managed workflow records only, including unfinished, failed and abandoned attempts. First evaluations and operator reviews remain separate; no new execution or grading.',
    costScope:'Elapsed intervals and intervention counts come from recorded events. Human active time, product charges and unrecorded work remain unknown. Open intervals are not completed waits.',
  };
}

export function officeWorkflowReportHTML(report:ReturnType<typeof officeWorkflowReport>) {
  const table=(headers:string[],rows:string[][])=>`<table><thead><tr>${headers.map(h=>`<th>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${escape(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const sections=report.runs.map(run=>{
    const requirements=table(['验收项','首次机器判定','累计人工复核','当前采用结论','实际观察与适用范围'],run.requirementDecisions.map(r=>[
      `${r.id} · ${r.description}`,decisions[r.firstMachineDecision]??r.firstMachineDecision,
      r.operatorReview?(decisions[r.operatorReview.decision]??r.operatorReview.decision):'尚未复核',
      r.effective?`${decisions[r.effective.decision]??r.effective.decision} · ${r.effective.basis==='operator-review'?'人工复核':'首次机器判定'}`:'未汇总',
      r.operatorReview?`${r.operatorReview.summary}\n范围：${r.operatorReview.scope}\n证据：${r.operatorReview.evidenceIds.join('、')}`:'',
    ]));
    const issues=run.requirementDecisions.filter(r=>r.operatorReview?.issue).map(r=>{
      const issue=r.operatorReview!.issue!;
      return `<section><h4>${escape(r.id)} · ${escape(issue.category)} · ${escape(issue.status)}</h4>
        <p>观察：${escape(issue.observed)}\n预期：${escape(issue.expected)}\n当前解释：${escape(issue.hypothesis)}\n其他可能：${escape(issue.alternatives.join('；'))}\n尚不确定：${escape(issue.unknowns.join('；'))}\n修复状态：${escape(issue.repairStatus)}\n下一步：${escape(issue.nextAction)}</p>
        ${issue.confirmation?`<p>区分性观察：${escape(issue.confirmation.observation)}\n证据：${escape(issue.confirmation.evidenceIds.join('、'))}</p>`:''}</section>`;
    }).join('');
    return `<article><h2>${escape(run.caseId)} · ${escape(run.product)}</h2>
      <p>开发记录整题交付分：${escape(run.deliveryScore.totalScore ?? '待定')}；已判验收项 ${run.deliveryScore.measured}/${run.deliveryScore.required}。全部必需项通过计 100 分，已确认失败计 0 分，无效测量单列。</p>
      <p>记录：${escape(run.id)}\n状态：${escape(statuses[run.status])} · 来源：${escape(run.provenance)}\n更新时间：${escape(run.updatedAt)}</p>
      <p>首次机器验收：${escape(run.evaluation?decisions[run.evaluation.overallAcceptance]??run.evaluation.overallAcceptance:'未形成判定')}\n累计人工复核：${escape(run.reviewSummary?decisions[run.reviewSummary.decision]:'尚未复核')}</p>
      ${run.acceptanceSummary?`<p>当前合并验收：${escape(decisions[run.acceptanceSummary.decision])}\n待处理：${escape(run.acceptanceSummary.pendingRequirementIds.join('、')||'无')}\n已复用机器判定：${escape(run.acceptanceSummary.reusedMachineRequirementIds.join('、')||'无')}</p>`:''}
      ${run.failure?`<p class="problem">处理失败：${escape(run.failure)}</p>`:''}${run.recordingGap?'<p class="problem">事件记录存在中断，不能视作完整执行。</p>':''}
      <h3>验收与归因</h3>${run.evaluation?requirements:'<p>尚无首次机器验收；本条记录保留，不计作通过或零分。</p>'}${issues}
      <h3>交付与证据绑定</h3><p>公开材料：${escape(run.packetSha256)}\n冻结收据：${escape(run.receiptSha256)}\n首次验收：${escape(run.evaluationSha256)}\n最新人工复核：${escape(run.reviewSummary?.id)}</p>
      ${table(['冻结交付文件','字节','SHA-256'],run.files.map(f=>[f.name,String(f.bytes),f.sha256]))}
      ${table(['复核证据','标识','SHA-256'],run.reviewEvidence.map(e=>[e.name,e.id,e.sha256]))}
      ${(run.nativeInspections??[]).length?'<h3>原生打开观察</h3>'+table(['文件','观察状态','打开','页数','副本编辑并撤销','原件不变','错误','证据'],(run.nativeInspections??[]).map(o=>[
        o.name,o.state,o.nativeOpened?'已观察':'未确认',o.pages===null?'未知':String(o.pages),o.editableObserved===null?'未观察':o.editableObserved?'已观察':'未通过',
        o.sourceUnchanged===true?'已核对':'未确认',o.error?`${o.error.errorClass}: ${o.error.error}`:'',o.evidenceIds.join('、')])):''}
      <h3>输入保护</h3><p>前后文件对照：${escape(run.inputFileComparison?.state??'未收齐')}；实际客户端文件选择仍由操作者确认。</p>
      ${run.inputFileComparison?table(['文件','提交前SHA-256','结束后SHA-256','前后字节'],run.inputFileComparison.files.map(f=>[f.name,f.beforeSha256??'未记录',f.afterSha256??'未记录',f.unchanged===true?'一致':f.unchanged===false?'变化':'未收齐'])):''}
      <h3>已记录投入</h3><p>事件首尾间隔：${escape(run.cost.observedIntervalSeconds??'未知')} 秒；已闭合权限等待：${escape(run.cost.permissionWaitSeconds)} 秒；已闭合依赖准备：${escape(run.cost.dependencySetupSeconds)} 秒；已记录人工介入：${run.cost.operatorInterventions} 次。\n未闭合区间：${escape(run.cost.unclosedIntervals.join('、')||'无')}。人工实际操作时长、产品费用和未记录工作：未知。</p>
      ${table(['现场事件','时间','观察'],run.events.map(e=>[e.event,e.observedAt,e.detail]))}
      <details><summary>人工复核历史（${run.reviewHistory.length}次）</summary>${table(['时间','填写者','变更项','当时累计判定','SHA-256'],run.reviewHistory.map(r=>[r.createdAt,r.reviewer,r.amendedRequirementIds.join('、'),decisions[r.decision],r.sha256]))}</details>
    </article>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ZXBench 办公执行记录报告</title>
    <style>body{font:16px/1.65 system-ui,sans-serif;max-width:1200px;margin:32px auto;padding:0 20px;color:#20252b}h1,h2,h3{line-height:1.3}article{border-top:2px solid #526b83;margin-top:32px;padding-top:16px}p,td{white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0}td,th{border:1px solid #c8d0d8;padding:8px;text-align:left;vertical-align:top}.problem{color:#9b2626}@media print{body{margin:0;max-width:none}h2,h3{break-after:avoid}tr{break-inside:avoid}}</style>
    <h1>ZXBench 办公执行记录报告</h1><p>生成时间：${escape(report.createdAt)}</p>
    <p>全部尝试 ${report.counts.allAttempts} 条，涉及 ${report.counts.cases} 个任务；已形成首次机器判定 ${report.counts.withFirstEvaluation} 条，尚无首次判定 ${report.counts.withoutFirstEvaluation} 条。失败、中止及未完成记录均保留。</p>
    <p>机器判定与人工复核分列；人工填写者身份与独立性未认证，实际产品执行仍为操作者登记。本报告不计算产品排名，也不新增正式成绩。</p>
    ${table(['状态','记录数'],Object.entries(report.counts.byStatus).map(([s,n])=>[statuses[s as OfficeWorkflowRun['status']],String(n)]))}
    ${sections||'<p>当前没有运行记录。</p>'}</html>`;
}
