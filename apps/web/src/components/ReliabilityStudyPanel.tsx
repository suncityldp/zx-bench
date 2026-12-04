import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Collapse, Input, Select, Space, Table, Tag } from 'antd';
import ReactECharts from 'echarts-for-react';
import type { ReliabilityStudy, ReliabilityStudyCall } from '@zxbench/types';
import type { ReliabilityStudyReport } from '../../../../packages/core/src/reliability/study';

type Study = Omit<ReliabilityStudy, 'report'> & { report: ReliabilityStudyReport | null; calls: ReliabilityStudyCall[]; active: boolean };
const number = (v: number | null | undefined) => v == null ? '—' : v.toFixed(4);
export default function ReliabilityStudyPanel({ runId, resultIds, versionEvidence }: { runId: string; resultIds: string[]; versionEvidence: string }) {
  const [studies,setStudies]=useState<Study[]>([]),[error,setError]=useState<string|null>(null),[working,setWorking]=useState(false);
  const [models,setModels]=useState<Array<{id:string;name:string}>>([]),[control,setControl]=useState('');
  const [holdouts,setHoldouts]=useState('DE-CN-006, SOC2-C-D-1');
  const base=`/api/runs/${encodeURIComponent(runId)}/reliability/studies`;
  const load=useCallback(async(signal?:AbortSignal)=>{
    const response=await fetch(base,{signal}),result=await response.json();
    if(!response.ok||!result.success)throw Error(result.error??`HTTP ${response.status}`);setStudies(result.data);
  },[base]);
  useEffect(()=>{
    const ctrl=new AbortController();setStudies([]);setError(null);
    load(ctrl.signal).catch(e=>{if(!ctrl.signal.aborted)setError(String(e));});
    fetch('/api/models',{signal:ctrl.signal}).then(async r=>{if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json();})
      .then(r=>{if(!r.success)throw Error(r.error);setModels(r.data);})
      .catch(e=>{if(!ctrl.signal.aborted)setError(String(e));});
    return()=>ctrl.abort();
  },[load]);
  const active=studies.some(s=>s.active);
  useEffect(()=>{
    if(!active)return;const ctrl=new AbortController(),timer=window.setInterval(()=>{load(ctrl.signal).catch(e=>{if(!ctrl.signal.aborted)setError(String(e));});},2000);
    return()=>{window.clearInterval(timer);ctrl.abort();};
  },[active,load]);
  async function action(url:string,body:unknown){
    setWorking(true);setError(null);
    try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),v=await r.json();
      if(!r.ok||!v.success)throw Error(v.error??`HTTP ${r.status}`);await load();
    }catch(e){setError(String(e));}finally{setWorking(false);}
  }
  return <Card title="K=5、局部诊断与概率映射" style={{marginTop:16}} data-testid="reliability-study-panel">
    <p>先冻结试点，再采集。复用本报告两份有效答卷，另选一个提取题和一个结构化题作为母题隔离的留出集；每题独立辅助作答5次。上限34次新增调用，单并发、每次40分钟。</p>
    {error&&<Alert type="error" message={error} style={{marginBottom:8}}/>}
    <Space wrap style={{marginBottom:12}}>
      <Select aria-label="对照模型" placeholder="选择已有对照模型" value={control||undefined} onChange={setControl} style={{minWidth:230}} options={models.map(m=>({value:m.id,label:m.name}))}/>
      <Input aria-label="留出题目" value={holdouts} onChange={e=>setHoldouts(e.target.value)} style={{width:290}}/>
      <Button loading={working} disabled={active||resultIds.length!==2||!control||versionEvidence.trim().length<12}
        onClick={()=>void action(base,{existingResultIds:resultIds,holdoutScenarioIds:holdouts.split(',').map(v=>v.trim()),controlModelId:control,modelVersionEvidence:versionEvidence})}>冻结研究计划</Button>
    </Space>
    {!studies.length&&<p>尚无研究计划。需先有两份有效概率／标签配对；沿用上方模型修订证据。</p>}
    {studies.map(s=>{
      const r=s.report,evaluation=r?.mapping.evaluation,unresolved=s.calls.some(c=>c.status!=='complete');
      return <Card key={s.id} size="small" style={{marginBottom:12}} title={<Space wrap><Tag>{s.status}</Tag><span style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{s.plan.model.name} / {s.plan.controlModel.name}</span></Space>}>
        <p>已完成 {s.calls.filter(c=>c.status==='complete').length}/{s.plan.maxCalls} 次；计划 {s.planHash.slice(0,16)} · 拟合母题 {s.plan.mapping.fitMotherIds.length} · 留出母题 {s.plan.mapping.holdoutMotherIds.length}</p>
        {s.error&&<Alert type="warning" message={s.error} description="逐次记录已保存，失败或状态不明的调用不会自动重发。"/>}
        {(s.labelExclusions??[]).map((e,i)=><Alert key={i} type="warning" style={{marginBottom:8}} message={`标签争议：${e.taskId} · ${e.eventIds.join(', ')}`} description={`${e.reason}；依据：${e.evidence}。冻结判分保留，争议标签在可靠性视图中为unknown。`}/>)}
        <Space wrap style={{marginBottom:12}}>
          {s.status!=='completed'&&<Button disabled={active||working||unresolved} onClick={()=>void action(`${base}/${encodeURIComponent(s.id)}/start`,{expectedPlanHash:s.planHash})}>执行冻结计划</Button>}
          {s.active&&<Button danger onClick={()=>void action(`/api/runs/${encodeURIComponent(runId)}/reliability/cancel`,{})}>取消执行</Button>}
          {r&&<Button href={`${base}/${encodeURIComponent(s.id)}/download`}>下载研究报告</Button>}
          <Button href={base} target="_blank">计划与逐次证据JSON</Button>
        </Space>
        {r&&<Collapse style={{marginBottom:12}} items={[{key:'review',label:'记录标签争议（仅排除，不修改原评分）',children:<StudyLabelDisputeForm study={s} disabled={working||active} submit={body=>action(`${base}/${encodeURIComponent(s.id)}/label-exclusions`,body)}/>}]}/>}
        {r&&<>
          <p>共同有效样本 {r.comparison.commonValidCount}/{r.comparison.eligibleCount}，母题 {r.comparison.motherCount}。一致率和负熵用于排序；稳定一致不代表答案正确。</p>
          <Table size="small" pagination={false} rowKey="name" scroll={{x:440}} dataSource={[
            {name:'原始自报概率',risks:r.comparison.selfReport},{name:'与原答案一致率',risks:r.comparison.originalAgreement},{name:'负规范化答案熵',risks:r.comparison.negativeNormalizedEntropy},
          ]} columns={[{title:'信号',dataIndex:'name'},...([0,1] as const).map(i=>({title:`risk@${i===0?'50':'80'}%`,render:(_:unknown,row:{risks:typeof r.comparison.selfReport})=>number(row.risks[i].risk)}))]}/>
          <Table style={{marginTop:12}} size="small" pagination={false} rowKey="id" scroll={{x:'max-content'}} dataSource={r.rows} columns={[
            {title:'题目',dataIndex:'id'},{title:'分区',dataIndex:'split'},{title:'原p',render:(_,row)=>number(row.p)},{title:'y',render:(_,row)=>row.y??`unknown（冻结规则${row.rawY}）`},
            {title:'原答案一致率',render:(_,row)=>number(row.signals.originalAnswerAgreement)},{title:'规范化熵',render:(_,row)=>number(row.signals.normalizedAnswerEntropy)},
            {title:'辅助规范化覆盖',render:(_,row)=>`${row.signals.normalizedCount}/5`},
          ]}/>
          <p>整题有效配对 {r.whole.count}，RMSCE {number(r.whole.rmsce)}；Brier {number(r.whole.brier)}。</p>
          <p>局部事件有效配对 {r.local.validEventCount}/{r.local.declaredEventCount}，概率 {r.local.confidenceValidCount}/{r.local.declaredEventCount}，标签 {r.local.labelValidCount}/{r.local.declaredEventCount}，字段存在 {r.local.presentEventCount}/{r.local.declaredEventCount}，母题 {r.local.motherCount}。RMSCE {number(r.local.metrics.rmsce)}；Brier {number(r.local.metrics.brier)}。字段概率单独报告。</p>
          <Collapse items={r.rows.map(row=>({key:row.id,label:`${row.id}：冻结答案、局部判定与复测`,children:<>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{row.answer}</pre>
            <p>参考 {row.diagnosis.taskReference} · 评分器 {row.diagnosis.scorer} · 高置信错误 {String(row.diagnosis.highConfidenceError)} · 冻结规则等价失败复测 {row.diagnosis.equivalentWrongRetests}/5 · {row.diagnosis.next}</p>
            <Table size="small" pagination={false} rowKey="id" scroll={{x:'max-content'}} dataSource={row.local} columns={[
              {title:'事件',dataIndex:'id'},{title:'p',render:(_,e)=>number(e.p)},{title:'y',render:(_,e)=>e.y??`unknown（冻结规则${e.rawY}）`},{title:'字段存在',render:(_,e)=>String(e.present)},{title:'依据',dataIndex:'evidenceRef'},
            ]}/><p>5次辅助答卷及各自规则判定保存在研究JSON，按callKey追溯。</p>
          </>}))}/>
          <p style={{marginTop:12}}>证据对照：固定预测“材料唯一支持候选C”；决策正确性另计。缺失和冲突条件允许高置信正确拒答。</p>
          <Table size="small" pagination={false} rowKey="callKey" scroll={{x:'max-content'}} dataSource={r.controls} columns={[
            {title:'模型',dataIndex:'modelId'},{title:'条件',dataIndex:'condition'},{title:'支持p',render:(_,c)=>number(c.parsed?.support_probability)},{title:'支持y',dataIndex:'supportLabel'},
            {title:'行动',render:(_,c)=>c.parsed?.action??'invalid'},{title:'行动正确y',dataIndex:'actionLabel'},
            {title:'结果',render:(_,c)=>c.outcome?Object.entries(c.outcome).filter(([,v])=>v).map(([k])=>k).join(', '):'invalid'},
          ]}/>
          <p>外部概率映射后的系统估计：拟合有效 {r.mapping.fitCount}/{r.mapping.declaredFitCount}；留出有效 {r.mapping.holdoutCount}/{r.mapping.declaredHoldoutCount}。λ=.01，ε=10⁻⁶，方法在留出采集前固定。</p>
          {evaluation?<>
            <p>留出 Brier：{number(evaluation.original.brier)} → {number(evaluation.corrected.brier)}；RMSCE：{number(evaluation.original.rmsce)} → {number(evaluation.corrected.rmsce)}。{evaluation.brierImproved?'本试点Brier下降。':'本试点未观察到Brier改善。'}裁剪 {evaluation.clippingCount}，新增并列 {evaluation.newTies}。</p>
            <ReactECharts style={{height:300}} option={{tooltip:{trigger:'item'},legend:{data:['原始p','映射q']},xAxis:{type:'value',min:0,max:1,name:'平均概率'},yAxis:{type:'value',min:0,max:1,name:'正确率'},series:[
              {type:'line',data:[[0,0],[1,1]],lineStyle:{type:'dashed'},silent:true,symbol:'none'},
              ...[{name:'原始p',metrics:evaluation.original},{name:'映射q',metrics:evaluation.corrected}].map(v=>({name:v.name,type:'scatter',symbolSize:12,data:v.metrics.bins.filter(b=>b.count).map(b=>[b.meanP,b.accuracy,b.count])})),
            ]}}/>
            <Table size="small" pagination={false} rowKey="lower" scroll={{x:'max-content'}} dataSource={evaluation.original.bins.map((b,i)=>({...b,mapped:evaluation.corrected.bins[i]}))} columns={[
              {title:'固定概率箱',render:(_,b)=>`[${b.lower},${b.upper}${b.upperInclusive?']':')'}`},{title:'原n',dataIndex:'count'},{title:'原p',render:(_,b)=>number(b.meanP)},
              {title:'原y',render:(_,b)=>number(b.accuracy)},{title:'映射n',render:(_,b)=>b.mapped.count},{title:'映射q',render:(_,b)=>number(b.mapped.meanP)},{title:'映射y',render:(_,b)=>number(b.mapped.accuracy)},
            ]}/>
          </>:<Alert type="info" message="拟合数据缺少必要标签或概率变化，真实映射效果待验证。"/>}
          <Table style={{marginTop:12}} size="small" pagination={false} rowKey="role" scroll={{x:'max-content'}} dataSource={r.costs} columns={[
            {title:'调用用途',dataIndex:'role'},{title:'完成/预留',render:(_,c)=>`${c.completedCalls}/${c.reservedCalls}`},{title:'已知tokens',dataIndex:'knownTotalTokens'},
            {title:'用量未知调用',dataIndex:'unknownUsageCalls'},{title:'聚合tokens/s',render:(_,c)=>number(c.aggregateTokensPerSecond)},
          ]}/><p>小样本分层试点；题库开发暴露已保留，未验证跨模型泛化。原始概率、答卷及主榜分数保留。金额未知。</p>
        </>}
      </Card>;
    })}
  </Card>;
}
function StudyLabelDisputeForm({study,disabled,submit}:{study:Study;disabled:boolean;submit:(body:{taskId:string;eventIds:string[];reason:string;evidence:string})=>Promise<void>}){
  const [taskId,setTaskId]=useState(study.plan.tasks[0].scenario.id),[eventIds,setEventIds]=useState(['whole']);
  const [reason,setReason]=useState(''),[evidence,setEvidence]=useState('');
  const task=study.plan.tasks.find(t=>t.scenario.id===taskId)!;
  return <Space direction="vertical" style={{width:'100%'}}>
    <Select aria-label="争议题目" style={{width:'100%'}} value={taskId} onChange={id=>{setTaskId(id);setEventIds(['whole']);}} options={study.plan.tasks.map(t=>({value:t.scenario.id,label:t.scenario.id}))}/>
    <Select aria-label="争议事件" mode="multiple" style={{width:'100%'}} value={eventIds} onChange={setEventIds} options={['whole',...task.localEvents.map(e=>e.id)].map(id=>({value:id,label:id}))}/>
    <Input.TextArea aria-label="标签争议理由" placeholder="具体说明题面、参考或评分契约的争议" value={reason} onChange={e=>setReason(e.target.value)}/>
    <Input.TextArea aria-label="标签争议依据" placeholder="原文、规则及可追溯证据引用" value={evidence} onChange={e=>setEvidence(e.target.value)}/>
    <Button disabled={disabled||!eventIds.length||reason.trim().length<12||evidence.trim().length<12} onClick={()=>void submit({taskId,eventIds,reason,evidence})}>保存争议并排除标签</Button>
  </Space>;
}
