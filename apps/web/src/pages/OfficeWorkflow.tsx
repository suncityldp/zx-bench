import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Descriptions, Empty, Input, Select, Space, Table, Tag, Typography } from 'antd';
import type { OfficeWorkflowCatalog, OfficeWorkflowRun } from '@zxbench/types';
import OfficeReview from './OfficeReview';

const statuses:Record<OfficeWorkflowRun['status'],string>={preparing:'正在准备',prepared:'材料已准备',preparation_failed:'准备失败',
  running:'已登记客户端执行',sealing:'正在封存',collection_failed:'收件失败',evaluation_failed:'机器验收失败',evaluated:'首次机器验收完成',abandoned:'已结束登记'};
const eventLabels:Record<string,string>={task_submitted:'任务提交',artifact_ready:'交付就绪',attempt_finished:'执行结束',permission_requested:'等待权限',permission_resolved:'权限等待结束',
  dependency_setup_started:'开始依赖准备',dependency_setup_finished:'依赖准备结束',operator_intervention:'人工介入',environment_error:'环境异常'};
const decisions:Record<string,string>={pass:'通过',fail:'发现问题',review_required:'待复核',unmeasured:'未测',invalid_measurement:'无效测量'};
const errors:Record<string,string>={OFFICE_WORKFLOW_ENVIRONMENT_BUSY:'该环境已有执行中的任务，请先确认客户端已结束，再结束对应登记。',
  OFFICE_WORKFLOW_UNCLOSED_INTERVAL:'仍有未结束的权限等待或依赖准备，请先补记结束事件。',
  OFFICE_WORKFLOW_EVIDENCE_INVALID:'文件完整性检查未通过。已停止操作，请保留现场排查。',
  OFFICE_WORKFLOW_RECORDING_GAP:'执行事件与运行记录不一致，需保留原件并人工排查。',
  OFFICE_WORKFLOW_CONFLICT:'当前状态不允许此操作，或存在同名不同内容文件。请刷新核验。',
  OFFICE_WORKFLOW_BUSY:'运行记录正被占用，请稍后刷新重试。',OFFICE_WORKFLOW_SIZE_LIMIT:'文件大小超出限制（单文件16MiB、合计64MiB）。'};
async function request<T>(url:string,method='GET',data?:unknown,headers:Record<string,string>={}):Promise<T>{
  const binary=data instanceof File;
  const response=await fetch(url,{method,headers:method==='GET'?{}:{'X-ZXBench-Office-Action':'1','Content-Type':binary?'application/octet-stream':'application/json',...headers},
    body:method==='GET'?undefined:binary?data:JSON.stringify(data)});
  const body=await response.json();if(!response.ok||!body.success)throw Error(body.error??'OFFICE_WORKFLOW_UNAVAILABLE');return body.data;
}
export default function OfficeWorkflow(){
  const [catalog,setCatalog]=useState<OfficeWorkflowCatalog>(),[runs,setRuns]=useState<OfficeWorkflowRun[]>([]),[selected,setSelected]=useState<string>();
  const [caseId,setCaseId]=useState<string>(),[product,setProduct]=useState<string>(),[environmentId,setEnvironmentId]=useState<string>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[observation,setObservation]=useState(''),[attested,setAttested]=useState(false);
  const [inputAttested,setInputAttested]=useState(false);
  const [event,setEvent]=useState('operator_intervention'),[artifact,setArtifact]=useState<string>();
  const createKey=useRef<string>();const createBinding=useRef('');
  const run=runs.find(r=>r.id===selected);
  const refresh=async()=>{
    const [c,r]=await Promise.all([request<OfficeWorkflowCatalog>('/api/office/workflow'),request<OfficeWorkflowRun[]>('/api/office/runs')]);
    setCatalog(c);setRuns(r);setCaseId(v=>v??c.cases[0]?.id);setProduct(v=>v??c.products[0]?.id);setEnvironmentId(v=>v??c.environments[0]?.id);
  };
  const perform=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(String((e as Error).message));}finally{setBusy(false);}};
  useEffect(()=>{void perform(refresh);},[]);
  const update=(value:OfficeWorkflowRun)=>{setRuns(rows=>[value,...rows.filter(r=>r.id!==value.id)]);setSelected(value.id);setAttested(false);setInputAttested(false);};
  const action=async(name:string,data:unknown)=>{
    if(!run)return;update(await request<OfficeWorkflowRun>(`/api/office/runs/${run.id}/${name}`,'POST',data));
  };
  useEffect(()=>{setObservation('');setAttested(false);setInputAttested(false);setArtifact(undefined);},[selected]);
  return <Card title="办公评测工作台" style={{marginTop:16}} data-testid="office-workflow">
    <Alert type="info" showIcon message="在产品客户端执行，在这里登记与验收"
      description="准备公开材料后，由操作者在 WorkBuddy 或豆包工作中提交；这里不会自动启动客户端。执行事件为操作者记录，不能独立证明产品运行。新登记不会自动加入已发布的8次交付报告。" />
    {catalog?.provenance==='offline-qa'&&<Alert type="warning" message="离线软件验证环境：本页记录不计入产品实测" style={{marginTop:12}} />}
    {error&&<Alert type="error" showIcon message="操作未完成" description={errors[error]??`请保留当前记录并刷新核验（${error}）。`} style={{marginTop:12}} />}
    <Space wrap className="office-toolbar">
      <Select aria-label="新任务类别" value={caseId} onChange={setCaseId} style={{width:180}} options={catalog?.cases.map(c=>({value:c.id,label:c.title}))} />
      <Select aria-label="执行产品" value={product} onChange={setProduct} style={{width:150}} options={catalog?.products.map(p=>({value:p.id,label:p.title}))} />
      <Select aria-label="执行环境" value={environmentId} onChange={setEnvironmentId} style={{width:270,maxWidth:'100%'}} options={catalog?.environments.map(e=>({value:e.id,label:e.title}))} />
      <Button type="primary" loading={busy} disabled={!caseId||!product||!environmentId} onClick={()=>void perform(async()=>{
        const binding=JSON.stringify({caseId,product,environmentId});
        if(!createKey.current||createBinding.current!==binding){createKey.current=crypto.randomUUID();createBinding.current=binding;}
        const result=await request<OfficeWorkflowRun>('/api/office/runs','POST',{caseId,product,environmentId,idempotencyKey:createKey.current});
        update(result);createKey.current=undefined;
      })}>准备公开材料</Button>
      <Button disabled={busy} onClick={()=>void perform(async()=>{setRuns([]);await refresh();})}>刷新运行记录</Button>
      <Button href="/api/office/workflow-report?format=html">导出执行记录报告</Button>
      <Button href="/api/office/workflow-report?format=json">下载完整记录JSON</Button>
    </Space>
    <Typography.Paragraph type="secondary">下方为桌面产品开发记录，正式准入状态见各运行的验收报告。</Typography.Paragraph>
    <Table rowKey="id" size="small" pagination={{pageSize:5}} scroll={{x:760}} dataSource={runs} columns={[
      {title:'任务',render:(_,r:OfficeWorkflowRun)=>catalog?.cases.find(c=>c.id===r.caseId)?.title??r.caseId},
      {title:'产品',render:(_,r:OfficeWorkflowRun)=>catalog?.products.find(p=>p.id===r.product)?.title??r.product},
      {title:'状态',render:(_,r:OfficeWorkflowRun)=><Tag>{statuses[r.status]}</Tag>},
      {title:'更新时间',render:(_,r:OfficeWorkflowRun)=>new Date(r.updatedAt).toLocaleString()},
      {title:'操作',render:(_,r:OfficeWorkflowRun)=><Button disabled={busy} onClick={()=>{setSelected(r.id);}}>查看运行</Button>},
    ]} />
    {!run?<Empty description="准备材料或选择一条运行记录" />:<div className="office-workflow-detail">
      <Descriptions size="small" column={1} bordered>
        <Descriptions.Item label="运行标识"><code>{run.id}</code></Descriptions.Item>
        <Descriptions.Item label="当前状态">{statuses[run.status]} · 正式计分未开放</Descriptions.Item>
        <Descriptions.Item label="执行记录">执行由操作者登记；输入文件对照另列，首次机器验收与人工复核分别保留</Descriptions.Item>
      </Descriptions>
      {run.recordingGap&&<Alert type="error" message="记录存在中断，停止后续操作并保留现场" />}
      {run.packetUrl&&<p><a href={run.packetUrl}>下载公开材料包</a>（只含题面与输入，供客户端读取）<br/><code>SHA-256 {run.packetSha256}</code></p>}
      {run.inputFileComparison&&<Card size="small" title="实际输入的前后文件对照" style={{marginBottom:16}}>
        <p>{({incomplete:'前后文件尚未收齐',unchanged:'已记录的整套前后文件字节一致',changed:'前后文件发生变化',
          different_input_material:'提交前文件与本题材料不一致'} as const)[run.inputFileComparison.state]}</p>
        <p>选择的是客户端实际读取的原文件，不是重新下载的材料包。文件由服务器计算校验值；实际文件选择由操作者确认。</p>
        <ul>{run.inputFileComparison.files.map(item=><li key={item.name}>{item.name}：提交前{item.beforeSha256?'已记录':'未记录'}，结束后{item.afterSha256?'已记录':'未记录'}
          {item.beforeMatchesMaterial===false?'；与题目材料不同':item.unchanged===false?'；前后不同':item.unchanged===true?'；字节一致':''}</li>)}</ul>
        {['prepared','running'].includes(run.status)&&<>
          <p><Checkbox checked={inputAttested} disabled={busy} onChange={e=>setInputAttested(e.target.checked)}>
            {run.status==='prepared'?'我将选择本次实际提供给客户端的整套原文件，并在提交任务前记录':'客户端已完成或停止，我将选择它实际读取的同一组原文件记录结束状态'}</Checkbox></p>
          <label>{run.status==='prepared'?'记录提交前原文件':'记录结束后原文件'}（单文件16MiB，前后合计64MiB）<br/>
            <input aria-label="选择实际输入文件" type="file" multiple disabled={busy||!inputAttested} onChange={e=>{
              const files=Array.from(e.target.files??[]);e.target.value='';
              const phase=run.status==='prepared'?'before':'after';
              void perform(async()=>{for(const file of files)update(await request<OfficeWorkflowRun>(
                `/api/office/runs/${run.id}/input-observations/${phase}/${encodeURIComponent(file.name)}`,'PUT',file,
                {'X-ZXBench-Input-Selection':'actual-client-input'}));});
            }}/>
          </label>
        </>}
      </Card>}
      {!['evaluated','abandoned','preparation_failed'].includes(run.status)&&<>
        <Input.TextArea aria-label="现场观察说明" placeholder="记录当前登录和工具状态、实际提交动作、等待或交付情况；不要填写账号凭据" value={observation} onChange={e=>setObservation(e.target.value)} maxLength={2000} rows={3} disabled={busy} />
        <p><Checkbox checked={attested} disabled={busy} onChange={e=>setAttested(e.target.checked)}>
          {run.status==='prepared'?'我已在客户端实际提交本题，并核对任务与环境':run.status==='running'?'我确认以下操作或交付已实际发生；结束登记前客户端已停止或完成':'我确认重试只收取和检查同一批交付'}</Checkbox></p>
      </>}
      {run.status==='prepared'&&<Space wrap><Button type="primary" disabled={busy||!attested||!observation.trim()} onClick={()=>void perform(()=>action('start',{submittedInClient:true,observation}))}>记录已在客户端提交</Button>
        <Button disabled={busy||!observation.trim()} onClick={()=>void perform(()=>action('abandon',{observation}))}>放弃未提交任务</Button></Space>}
      {run.status==='running'&&<>
        <Space wrap><Select aria-label="记录事件类型" value={event} onChange={setEvent} style={{width:180}} options={Object.keys(eventLabels).filter(k=>!['task_submitted','artifact_ready','attempt_finished'].includes(k)).map(k=>({value:k,label:eventLabels[k]}))} />
          <Button disabled={busy||!attested||!observation.trim()} onClick={()=>void perform(()=>action('event',{event,detail:observation}))}>记录现场事件</Button>
          <Button disabled={busy||!attested||!observation.trim()} onClick={()=>void perform(()=>action('abandon',{clientStopped:true,observation}))}>记录客户端已停止并结束</Button></Space>
        {run.caseId==='OFF-DEV-05'&&<p>员工手册任务请同时上传修订后的DOCX和独立变更清单；仅交DOCX会记为缺项。</p>}
        <p><label>接收客户端交付（同名文件不可覆盖；单文件16MiB）<br/><input aria-label="上传交付文件" type="file" multiple disabled={busy} accept=".docx,.xlsx,.pptx,.pdf,.md,.txt,.csv,.json" onChange={e=>{
          const files=Array.from(e.target.files??[]);e.target.value='';void perform(async()=>{
            for(const file of files)update(await request<OfficeWorkflowRun>(`/api/office/runs/${run.id}/files/${encodeURIComponent(file.name)}`,'PUT',file));
          });
        }} /></label></p>
      </>}
      {!!run.files.length&&<><h4>本次已接收文件</h4><ul>{run.files.map(f=><li key={f.name}>{f.downloadUrl?<a href={f.downloadUrl}>{f.name}（冻结原件）</a>:f.name} · {f.bytes.toLocaleString()} 字节<details><summary>完整性信息</summary><code>{f.sha256}</code></details></li>)}</ul></>}
      {run.status==='evaluated'&&run.files.some(f=>/\.(docx|pdf)$/i.test(f.name))&&<Card size="small" title="原生打开与页面证据" style={{marginTop:16}}>
        <p>在交付副本上打开并生成页面证据，首次业务判定和原件保持不变。已有观察直接读取。</p>
        {run.files.filter(f=>/\.(docx|pdf)$/i.test(f.name)).map(file=>{
          const observation=run.nativeInspections?.filter(row=>row.artifactSha256===file.sha256).at(-1);
          return <div key={file.name}><span>{file.name}：</span>{observation?<>
            <Tag>{observation.state==='native_observed'?'已取得原生观察':observation.state==='running'?'观察记录待收齐':'原生观察未完成'}</Tag>
            <p>打开：{observation.nativeOpened?'已观察':'未确认'}；页数：{observation.pages??'未知'}；副本内编辑并撤销：{observation.editableObserved===null?'未观察':observation.editableObserved?'已观察':'未通过'}；原件不变：{observation.sourceUnchanged===true?'已核对':'未确认'}</p>
            {observation.error&&<p>{observation.error.error}</p>}
            <Space wrap>{run.reviewEvidence.filter(proof=>observation.evidenceIds.includes(proof.id)).map(proof=><a key={proof.id} href={proof.downloadUrl}>{proof.name}</a>)}</Space>
          </>:<Button disabled={busy} onClick={()=>void perform(()=>action('native-inspection',{name:file.name,artifactSha256:file.sha256}))}>生成原生打开证据</Button>}</div>;
        })}
      </Card>}
      {['running','collection_failed','evaluation_failed','sealing'].includes(run.status)&&<Space wrap>
        <Select aria-label="选择主交付文件" placeholder="选择主文档或工作簿" value={artifact} onChange={setArtifact} style={{width:270,maxWidth:'100%'}} options={run.files.filter(f=>f.name.toLowerCase().endsWith(run.caseId==='OFF-DEV-05'?'.docx':'.xlsx')).map(f=>({value:f.name,label:f.name}))} />
        <Button type="primary" disabled={busy||!attested||!observation.trim()||!artifact} onClick={()=>void perform(()=>action('seal',{completionAttested:true,artifact,observation}))}>封存交付并进行首次机器验收</Button>
      </Space>}
      {run.failure&&<Alert type="warning" message="处理失败，原文件保留" description={errors[run.failure]??run.failure} />}
      {run.evaluation&&<Card size="small" title={`首次机器验收：${decisions[run.evaluation.overallAcceptance]??run.evaluation.overallAcceptance}`} style={{marginTop:16}}>
        <Alert type="info" message="首次机器判定和人工复核历史保留；逐项合并结果与剩余事项列在下方" />
        <ul>{run.evaluation.requirements.map(r=><li key={r.id}>{r.id} · {r.description??r.kind}：{decisions[r.decision]??r.decision}</li>)}</ul>
        <p>独立收据 SHA-256：<code>{run.receiptSha256}</code></p><p>首次验收 SHA-256：<code>{run.evaluationSha256}</code></p>
      </Card>}
      {run.status==='evaluated'&&<OfficeReview key={run.id} run={run} onUpdated={update} />}
      <h4>执行事件记录</h4><ol>{run.events.map(e=><li key={e.sequence}>{eventLabels[e.event]??e.event} · {new Date(e.observedAt).toLocaleString()}<p>{e.detail}</p></li>)}</ol>
    </div>}
  </Card>;
}
